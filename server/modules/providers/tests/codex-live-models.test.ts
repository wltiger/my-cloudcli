import assert from 'node:assert/strict';
import test from 'node:test';

import { CODEX_PREDEFINED_MODELS } from '@/modules/providers/list/codex/codex-models.provider.js';
import { CodexLiveProviderModels, createCodexModelCatalogResolver } from '@/modules/providers/list/codex/codex-live-models.js';

/** One `codex debug models` entry, trimmed to the fields CloudCLI reads. */
const entry = (
  slug: string,
  priority: number,
  options: { visibility?: string; levels?: string[]; defaultLevel?: string } = {},
) => ({
  slug,
  display_name: slug.toUpperCase(),
  description: `${slug} description`,
  default_reasoning_level: options.defaultLevel ?? 'low',
  supported_reasoning_levels: (options.levels ?? ['low', 'high']).map((effort) => ({
    effort,
    description: `${effort} effort`,
  })),
  visibility: options.visibility ?? 'list',
  priority,
});

const catalog = (...models: unknown[]) => JSON.stringify({ models });

/** A resolver over a fake CLI and clock; `reads` counts how often the CLI ran. */
const createResolver = (outputs: Array<string | Error>, clock = { now: 0 }) => {
  let reads = 0;
  const resolve = createCodexModelCatalogResolver({
    readCatalog: async () => {
      const output = outputs[Math.min(reads, outputs.length - 1)];
      reads += 1;
      if (output instanceof Error) {
        throw output;
      }
      return output;
    },
    now: () => clock.now,
  });
  return { resolve, clock, reads: () => reads };
};

const values = (definition: { OPTIONS: Array<{ value: string }> }) =>
  definition.OPTIONS.map((option) => option.value);

const flushBackgroundWork = () => new Promise((resolve) => setImmediate(resolve));

test('lists the visible models Codex reports, in its priority order, with their effort levels', async () => {
  const { resolve } = createResolver([catalog(
    entry('gpt-6.1-terra', 3, { levels: ['low', 'medium'], defaultLevel: 'medium' }),
    entry('gpt-6.2-sol', 1),
    entry('gpt-reserve', 4, { visibility: 'hide' }),
    entry('gpt-6.2-astra', 2),
  )]);

  const definition = await resolve(CODEX_PREDEFINED_MODELS);

  assert.deepEqual(values(definition), ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra']);
  assert.equal(definition.DEFAULT, 'gpt-6.2-sol');
  assert.deepEqual(definition.OPTIONS[2], {
    value: 'gpt-6.1-terra',
    label: 'GPT-6.1-TERRA',
    description: 'gpt-6.1-terra description',
    effort: {
      default: 'medium',
      values: [
        { value: 'low', description: 'low effort' },
        { value: 'medium', description: 'medium effort' },
      ],
    },
  });
});

test('keeps only the newest model of each family, comparing versions as numbers', async () => {
  const { resolve } = createResolver([catalog(
    entry('gpt-6.2-sol', 1),
    entry('gpt-6.10-sol', 2),
    entry('gpt-6-sol', 3),
    entry('gpt-6-luna', 4),
    entry('gpt-5.6-luna', 5),
    entry('gpt-5.5', 6),
    entry('codex-auto-review', 7),
  )]);

  const definition = await resolve(CODEX_PREDEFINED_MODELS);

  assert.deepEqual(values(definition), ['gpt-6.10-sol', 'gpt-6-luna']);
  assert.equal(definition.DEFAULT, 'gpt-6.10-sol');
});

test('the real Codex listing of 2026-12-05 reduces to one model per family', async () => {
  const { resolve } = createResolver([catalog(
    entry('gpt-6.2-sol', 1),
    entry('gpt-6.2-astra', 2),
    entry('gpt-6.1-terra', 3),
    entry('gpt-reserve', 4, { visibility: 'hide' }),
    entry('gpt-6.1-sol', 5),
    entry('gpt-6-astra', 6),
    entry('gpt-6-sol', 7),
    entry('gpt-6-luna', 8),
    entry('gpt-5.6-sol', 9, { visibility: 'hide' }),
    entry('gpt-5.6-terra', 10, { visibility: 'hide' }),
    entry('gpt-5.6-luna', 11),
    entry('codex-auto-review', 12, { visibility: 'hide' }),
  )]);

  const definition = await resolve(CODEX_PREDEFINED_MODELS);

  assert.deepEqual(values(definition), ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6-luna']);
  assert.equal(definition.DEFAULT, 'gpt-6.2-sol');
});

for (const [name, output] of [
  ['the CLI fails', new Error('spawn codex ENOENT')],
  ['the output is not JSON', 'Error: not logged in'],
  ['the listing is empty', catalog()],
  ['no listed model has a family', catalog(entry('gpt-5.5', 1), entry('gpt-6-sol', 2, { visibility: 'hide' }))],
] as const) {
  test(`falls back to the shipped catalog, newest per family, when ${name}`, async () => {
    const { resolve } = createResolver([output]);

    const definition = await resolve(CODEX_PREDEFINED_MODELS);

    assert.deepEqual(values(definition), ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-luna']);
    // The shipped default (gpt-5.6-sol) is filtered out, so its family's newest takes its place.
    assert.equal(definition.DEFAULT, 'gpt-6.1-sol');
    assert.deepEqual(
      definition.OPTIONS.find((option) => option.value === 'gpt-6.1-sol'),
      CODEX_PREDEFINED_MODELS.OPTIONS.find((option) => option.value === 'gpt-6.1-sol'),
    );
  });
}

test('the fallback keeps the shipped default when it survives, and takes the first model when its family is gone', async () => {
  const shipped = {
    OPTIONS: [
      { value: 'gpt-7-nova', label: 'Nova' },
      { value: 'gpt-6-luna', label: 'Luna' },
    ],
    DEFAULT: 'gpt-6-luna',
  };
  const { resolve } = createResolver([new Error('offline')]);
  assert.equal((await resolve(shipped)).DEFAULT, 'gpt-6-luna');

  const { resolve: resolveOrphan } = createResolver([new Error('offline')]);
  assert.equal((await resolveOrphan({ ...shipped, DEFAULT: 'gpt-5.5' })).DEFAULT, 'gpt-7-nova');
});

test('serves a listing from the cache for five minutes, then refreshes it in the background', async () => {
  const { resolve, clock, reads } = createResolver([
    catalog(entry('gpt-6.2-sol', 1)),
    catalog(entry('gpt-6.3-sol', 1)),
  ]);

  const [first, second] = await Promise.all([
    resolve(CODEX_PREDEFINED_MODELS),
    resolve(CODEX_PREDEFINED_MODELS),
  ]);
  assert.equal(reads(), 1, 'concurrent loads share one CLI run');
  assert.deepEqual(values(first), ['gpt-6.2-sol']);
  assert.deepEqual(values(second), ['gpt-6.2-sol']);

  clock.now = 5 * 60_000 - 1;
  assert.deepEqual(values(await resolve(CODEX_PREDEFINED_MODELS)), ['gpt-6.2-sol']);
  assert.equal(reads(), 1);

  clock.now = 5 * 60_000;
  assert.deepEqual(values(await resolve(CODEX_PREDEFINED_MODELS)), ['gpt-6.2-sol'], 'a stale listing is served at once');
  await flushBackgroundWork();
  assert.equal(reads(), 2);
  assert.deepEqual(values(await resolve(CODEX_PREDEFINED_MODELS)), ['gpt-6.3-sol']);
});

test('a failed refresh keeps the last good listing and retries after thirty seconds', async () => {
  const { resolve, clock, reads } = createResolver([
    catalog(entry('gpt-6.2-sol', 1)),
    new Error('timed out'),
    catalog(entry('gpt-6.3-sol', 1)),
  ]);

  await resolve(CODEX_PREDEFINED_MODELS);
  clock.now = 5 * 60_000;
  await resolve(CODEX_PREDEFINED_MODELS);
  await flushBackgroundWork();
  assert.equal(reads(), 2);
  assert.deepEqual(values(await resolve(CODEX_PREDEFINED_MODELS)), ['gpt-6.2-sol']);

  clock.now += 30_000 - 1;
  await resolve(CODEX_PREDEFINED_MODELS);
  await flushBackgroundWork();
  assert.equal(reads(), 2);

  clock.now += 1;
  await resolve(CODEX_PREDEFINED_MODELS);
  await flushBackgroundWork();
  assert.equal(reads(), 3);
  assert.deepEqual(values(await resolve(CODEX_PREDEFINED_MODELS)), ['gpt-6.3-sol']);
});

test('while no read has succeeded, the retry after thirty seconds is waited on', async () => {
  const { resolve, clock, reads } = createResolver([
    new Error('offline'),
    catalog(entry('gpt-6.2-sol', 1)),
  ]);

  assert.equal((await resolve(CODEX_PREDEFINED_MODELS)).DEFAULT, 'gpt-6.1-sol');
  clock.now = 30_000 - 1;
  assert.equal((await resolve(CODEX_PREDEFINED_MODELS)).DEFAULT, 'gpt-6.1-sol', 'the fallback stands in meanwhile');
  await flushBackgroundWork();
  assert.equal(reads(), 1);

  // A page reads the catalog once, when it opens: it must get the listing, not the fallback again.
  clock.now = 30_000;
  assert.deepEqual(values(await resolve(CODEX_PREDEFINED_MODELS)), ['gpt-6.2-sol']);
  assert.equal(reads(), 2);
});

test('Codex off Bedrock passes the built-in catalog to the live resolver', async () => {
  const resolved = { OPTIONS: [{ value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' }], DEFAULT: 'gpt-6.2-sol' };
  const models = new CodexLiveProviderModels({ readBedrockTarget: async () => null }, async (fallback) => {
    assert.equal(fallback, CODEX_PREDEFINED_MODELS);
    return resolved;
  });

  assert.equal(await models.getSupportedModels(), resolved);
});

test('Codex on Bedrock preserves the catalog and skips the live resolver', async () => {
  const options = [
    { value: 'openai.gpt-6-astra', label: 'GPT-6 Astra' },
    { value: 'openai.gpt-6-sol', label: 'GPT-6 Sol' },
  ];
  const source = { region: 'us-east-1', refreshedAt: '2026-12-04T00:00:00.000Z' };
  let resolves = 0;
  const models = new CodexLiveProviderModels({
    readBedrockTarget: async () => ({ endpoint: 'mantle', region: source.region }),
    loadBedrockCatalog: async () => ({ options, source }),
    readCliCatalog: async () => ({ models: [] }),
    readConfiguredModel: async () => 'openai.gpt-6-sol',
  }, async (fallback) => {
    resolves += 1;
    return fallback;
  });

  const result = await models.getSupportedModels();

  assert.equal(result.OPTIONS, options);
  assert.equal(result.DEFAULT, 'openai.gpt-6-sol');
  assert.equal(result.BEDROCK, source);
  assert.equal(resolves, 0);
});

test('refreshing Codex off Bedrock also uses the live resolver', async () => {
  const resolved = { OPTIONS: [{ value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' }], DEFAULT: 'gpt-6.2-sol' };
  const models = new CodexLiveProviderModels({ readBedrockTarget: async () => null }, async (fallback) => {
    assert.equal(fallback, CODEX_PREDEFINED_MODELS);
    return resolved;
  });

  assert.equal(await models.refreshSupportedModels(), resolved);
});
