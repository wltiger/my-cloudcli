import { execFile } from 'node:child_process';

import { createCodexProcessEnv, resolveCodexCli } from '@/modules/providers/list/codex/codex-cli.js';
import { CodexProviderModels } from '@/modules/providers/list/codex/codex-models.provider.js';
import type { ProviderModelOption, ProviderModelsDefinition } from '@/shared/types.js';
import { readObjectRecord, readOptionalString } from '@/shared/utils.js';

/**
 * Fork-owned: the Codex model picker follows the catalog of the Codex CLI that
 * chats run (`codex debug models`, which merges the bundled catalog with
 * OpenAI's remote one), instead of a list CloudCLI ships and updates by hand.
 * Only the newest model of each family (`gpt-<version>-<family>`) is offered.
 * When the CLI cannot be read, the shipped catalog stands in, filtered the
 * same way. See docs/fork-customizations.md.
 */

/** Long enough for a refresh of OpenAI's remote catalog; the listing itself takes about a second. */
const CODEX_MODELS_TIMEOUT_MS = 15_000;
/** How long a successful listing is served before it is refreshed, as for OpenCode. */
const CODEX_MODELS_CACHE_TTL_MS = 5 * 60_000;
/** A failed read is retried sooner, so a transient failure does not pin the fallback. */
const CODEX_MODELS_FAILURE_TTL_MS = 30_000;
/** The output carries each model's full prompt template, so it runs to megabytes. */
const CODEX_MODELS_MAX_BUFFER = 64 * 1024 * 1024;

const MODEL_FAMILY_PATTERN = /^gpt-(\d+(?:\.\d+)*)-([a-z]+)$/;

/**
 * Runs `codex debug models` on the Codex CLI that chats run and returns its
 * stdout. The native binary runs directly, as the SDK runs it: through the npm
 * launcher, a timeout on Windows would kill only the launcher and leave the
 * native process behind.
 */
function readInstalledCodexCatalog(): Promise<string> {
  const cli = resolveCodexCli();
  if (!cli) {
    return Promise.reject(new Error('The Codex CLI is not installed.'));
  }

  return new Promise((resolve, reject) => {
    execFile(
      cli.executablePath,
      ['debug', 'models'],
      {
        env: createCodexProcessEnv(cli),
        timeout: CODEX_MODELS_TIMEOUT_MS,
        maxBuffer: CODEX_MODELS_MAX_BUFFER,
        windowsHide: true,
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
}

/** The visible models of a `codex debug models` listing, in Codex's own priority order. */
function parseCodexCatalog(output: string): ProviderModelOption[] {
  const parsed = readObjectRecord(JSON.parse(output));
  if (!Array.isArray(parsed?.models)) {
    return [];
  }

  return parsed.models
    .map((model: unknown) => readObjectRecord(model))
    .filter((model): model is Record<string, unknown> => Boolean(model)
      && model?.visibility === 'list'
      && Boolean(readOptionalString(model?.slug)))
    .map((model, index) => ({ model, index }))
    .sort((a, b) => {
      const priorityA = typeof a.model.priority === 'number' ? a.model.priority : Number.MAX_SAFE_INTEGER;
      const priorityB = typeof b.model.priority === 'number' ? b.model.priority : Number.MAX_SAFE_INTEGER;
      return priorityA - priorityB || a.index - b.index;
    })
    .map(({ model }) => toModelOption(model));
}

function toModelOption(model: Record<string, unknown>): ProviderModelOption {
  const slug = readOptionalString(model.slug) as string;
  const levels = Array.isArray(model.supported_reasoning_levels) ? model.supported_reasoning_levels : [];
  const effortValues = levels.flatMap((level: unknown) => {
    const record = readObjectRecord(level);
    const value = readOptionalString(record?.effort);
    if (!value) {
      return [];
    }
    const description = readOptionalString(record?.description);
    return [description ? { value, description } : { value }];
  });
  const defaultEffort = readOptionalString(model.default_reasoning_level);
  const description = readOptionalString(model.description);

  return {
    value: slug,
    label: readOptionalString(model.display_name) ?? slug,
    ...(description ? { description } : {}),
    ...(effortValues.length > 0
      ? { effort: { ...(defaultEffort ? { default: defaultEffort } : {}), values: effortValues } }
      : {}),
  };
}

function readFamily(slug: string): { family: string; version: number[] } | null {
  const match = MODEL_FAMILY_PATTERN.exec(slug);
  return match ? { family: match[2], version: match[1].split('.').map(Number) } : null;
}

function compareVersions(a: number[], b: number[]): number {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

/** Keeps the newest model of each family, in the order given; slugs outside the pattern are dropped. */
function keepNewestPerFamily(options: ProviderModelOption[]): ProviderModelOption[] {
  const newest = new Map<string, { value: string; version: number[] }>();
  for (const option of options) {
    const parsed = readFamily(option.value);
    if (!parsed) {
      continue;
    }
    const current = newest.get(parsed.family);
    if (!current || compareVersions(parsed.version, current.version) > 0) {
      newest.set(parsed.family, { value: option.value, version: parsed.version });
    }
  }

  const kept = new Set([...newest.values()].map((entry) => entry.value));
  return options.filter((option) => kept.has(option.value));
}

/**
 * The shipped catalog, newest per family. Its default stays when it survives;
 * otherwise the newest model of its family takes its place, and the first
 * model only when that family is gone.
 */
function filterShippedCatalog(shipped: ProviderModelsDefinition): ProviderModelsDefinition {
  const options = keepNewestPerFamily(shipped.OPTIONS);
  if (options.length === 0) {
    return shipped;
  }

  const defaultFamily = readFamily(shipped.DEFAULT)?.family;
  const fallbackDefault = options.some((option) => option.value === shipped.DEFAULT)
    ? shipped.DEFAULT
    : options.find((option) => readFamily(option.value)?.family === defaultFamily)?.value ?? options[0].value;
  return { OPTIONS: options, DEFAULT: fallbackDefault };
}

type CodexModelCatalogResolverOptions = {
  readCatalog?: () => Promise<string>;
  now?: () => number;
};

/**
 * Builds the catalog resolver. The first read waits on the CLI; after that a
 * cached listing is served and, once stale, refreshed in the background. A
 * failed read keeps the last good listing and is retried sooner; while no read
 * has succeeded, an expired retry is waited on. Used by this file's
 * `resolveCodexModelCatalog`, and by the tests with a fake CLI and clock.
 */
export function createCodexModelCatalogResolver({
  readCatalog = readInstalledCodexCatalog,
  now = Date.now,
}: CodexModelCatalogResolverOptions = {}): (shipped: ProviderModelsDefinition) => Promise<ProviderModelsDefinition> {
  let cached: { options: ProviderModelOption[] | null; expiresAt: number } | null = null;
  let pending: Promise<void> | null = null;

  const refresh = (): Promise<void> => {
    pending ??= readCatalog()
      .then((output) => keepNewestPerFamily(parseCodexCatalog(output)))
      .catch(() => [] as ProviderModelOption[])
      .then((options) => {
        cached = options.length > 0
          ? { options, expiresAt: now() + CODEX_MODELS_CACHE_TTL_MS }
          : { options: cached?.options ?? null, expiresAt: now() + CODEX_MODELS_FAILURE_TTL_MS };
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };

  return async (shipped) => {
    const expired = cached !== null && now() >= cached.expiresAt;
    // Nothing good to serve yet (first read, or every read so far failed): wait
    // for the CLI, since a page reads the catalog only once, when it opens.
    if (!cached || (expired && !cached.options)) {
      await refresh();
    } else if (expired) {
      void refresh();
    }

    const options = cached?.options;
    return options && options.length > 0
      ? { OPTIONS: options, DEFAULT: options[0].value }
      : filterShippedCatalog(shipped);
  };
}

/** Used by the Codex models adapter: the picker catalog, from the CLI or the shipped fallback. */
export const resolveCodexModelCatalog = createCodexModelCatalogResolver();

/**
 * Used by CodexProvider to keep the fork's live picker catalog outside the
 * upstream adapter. Bedrock catalogs and their listing metadata pass through.
 * For other configurations, the upstream catalog is the live resolver's fallback.
 */
export class CodexLiveProviderModels extends CodexProviderModels {
  constructor(
    dependencies?: ConstructorParameters<typeof CodexProviderModels>[0],
    private readonly resolveCatalog: typeof resolveCodexModelCatalog = resolveCodexModelCatalog,
  ) {
    super(dependencies);
  }

  override async getSupportedModels(): Promise<ProviderModelsDefinition> {
    const catalog = await super.getSupportedModels();
    return catalog.BEDROCK ? catalog : this.resolveCatalog(catalog);
  }

  override async refreshSupportedModels(): Promise<ProviderModelsDefinition> {
    const catalog = await super.refreshSupportedModels();
    return catalog.BEDROCK ? catalog : this.resolveCatalog(catalog);
  }
}
