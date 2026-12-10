import { randomUUID } from 'node:crypto';

import { providerTokenUsageService, summarizeCodexTokenUsage } from '@/modules/providers/services/provider-token-usage.service.js';
import type { CompactionInfo, NormalizedMessage } from '@/shared/types.js';
import { AppError, createNormalizedMessage, readObjectRecord } from '@/shared/utils.js';

/**
 * Codex compacts without instructions, so `/compact <focus>` first sends this
 * message and compacts once Codex has answered it. `{focus}` becomes the one
 * `<compact_focus>` pair by which the message is recognized later.
 */
const COMPACT_FOCUS_TEMPLATE = [
  'Compacting next. Keep this in focus for the summary:',
  '{focus}',
  'Do not act on this. Just reply "OK".',
].join('\n');

/** The `error` of a compaction row that was stopped. */
export const COMPACTION_CANCELLED = 'cancelled';

export const CODEX_COMPACT_NO_THREAD = 'This chat has no Codex session to compact yet.';
export const CODEX_COMPACT_SHARED_THREAD = 'This session is open in the Codex TUI; use /compact there.';

/** A `/compact` message; `focus` is the text after the command. */
export type CodexCompactCommand = { focus?: string };

/** Used by the Codex runtime to recognize `/compact` and `/compact <focus>`. */
export function readCodexCompactCommand(command: string): CodexCompactCommand | null {
  const match = /^\/compact(?:\s+([\s\S]*))?$/.exec(command.trim());
  if (!match) return null;
  // The focus is sent inside one tag pair, so it cannot bring a pair of its own.
  const focus = match[1]?.replace(/<\/?compact_focus>/g, '').trim();
  return focus ? { focus } : {};
}

/** The message sent to Codex before a compaction with a focus. */
export function buildCompactFocusMessage(focus: string): string {
  return COMPACT_FOCUS_TEMPLATE.replace('{focus}', () => `<compact_focus>${focus}</compact_focus>`);
}

/** The focus inside a message's `<compact_focus>` pair, or null when it has none. Used by the Codex history reader. */
export function readCompactFocus(message: string): string | null {
  const match = /<compact_focus>([\s\S]*?)<\/compact_focus>/.exec(message);
  return match ? match[1].trim() : null;
}

/** Tokens the way Claude's compaction rows write them: 725k rather than 724,871. */
const formatTokenCount = (tokens: number): string => {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1)}M`;
  }
  return tokens >= 1_000 ? `${Math.round(tokens / 1_000)}k` : `${tokens}`;
};

/** A duration the way Claude's compaction rows write one: `2m 22s`. */
const formatDuration = (milliseconds: number): string => {
  const seconds = Math.round(milliseconds / 1_000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

/**
 * The visible text of a Codex compaction row, worded like Claude's, e.g.
 * `Compacted · manual · 23k → 26k tokens · 2s · focus: the API schema`.
 * Used by the live rows below and by the Codex history reader.
 */
export function describeCompaction(compact: CompactionInfo): string {
  if (compact.phase === 'running') {
    return 'Compacting conversation…';
  }
  if (compact.phase === 'failed') {
    return compact.error === COMPACTION_CANCELLED
      ? 'Compaction cancelled'
      : `Compaction failed${compact.error ? `: ${compact.error}` : ''}`;
  }
  const said = ['Compacted'];
  if (compact.trigger) {
    said.push(compact.trigger);
  }
  const { preTokens, postTokens } = compact;
  if (preTokens && postTokens) {
    said.push(`${formatTokenCount(preTokens)} → ${formatTokenCount(postTokens)} tokens`);
  } else if (postTokens) {
    said.push(`→ ${formatTokenCount(postTokens)} tokens`);
  } else if (preTokens) {
    said.push(`${formatTokenCount(preTokens)} tokens`);
  }
  if (compact.durationMs) {
    said.push(formatDuration(compact.durationMs));
  }
  if (compact.focus) {
    said.push(`focus: ${compact.focus}`);
  }
  return said.join(' · ');
}

/**
 * Whether Codex refused a steer: its turn takes none (a compaction or a
 * review, reported as `activeTurnNotSteerable`) or it has no running turn.
 */
export function isCodexSteerRefusal(error: unknown): boolean {
  if (!(error instanceof AppError)) return false;
  const data = readObjectRecord(readObjectRecord(error.details)?.rpcData);
  return Boolean(readObjectRecord(data?.codexErrorInfo)?.activeTurnNotSteerable)
    || /expected active turn|no active turn|not steerable/i.test(error.message);
}

type CompactionRow = {
  id: string;
  trigger: 'manual' | 'auto';
  focus?: string;
  startedAtMs?: number;
  preTokens?: number;
  postTokens?: number;
};

/**
 * The compaction rows of one Codex run. A `/compact` row shows from the moment
 * the compact is asked for and is finished by the compaction Codex then runs;
 * a compaction inside an ordinary turn gets an auto row of its own. A row
 * keeps one id from running to its end, so its end replaces it in the chat.
 *
 * Used by the Codex interactive provider.
 */
export function createCodexCompactionRows({ sessionId, threadId, send }: {
  sessionId: string;
  threadId: string;
  send: (message: NormalizedMessage) => void;
}) {
  const open = new Map<string, CompactionRow>();
  let manual: CompactionRow | undefined;
  // The row of the compaction Codex is running now.
  let current: CompactionRow | undefined;
  let usage: ReturnType<typeof summarizeCodexTokenUsage> = null;
  let recordedTokens: number | undefined;
  let recordedRead: Promise<void> | undefined;
  let recordedKnown = false;
  // A done row still waiting for that read.
  let waiting: Promise<void> | undefined;

  // Before a compaction this run has seen no usage of, the session's last
  // recorded usage is what the context held.
  const readRecordedTokens = () => {
    recordedRead ??= providerTokenUsageService.getCodexThreadUsage(threadId, sessionId).then(
      (recorded) => { recordedTokens = recorded?.used; recordedKnown = true; },
      () => { recordedKnown = true; },
    );
  };
  const show = (row: CompactionRow, compact: CompactionInfo) => {
    const info: CompactionInfo = { ...compact, trigger: row.trigger, ...(row.focus ? { focus: row.focus } : {}) };
    send(createNormalizedMessage({
      id: row.id, sessionId, provider: 'codex', kind: 'text', role: 'assistant', content: describeCompaction(info), compact: info,
    }));
  };
  const close = (row: CompactionRow) => {
    open.delete(row.id);
    if (current === row) current = undefined;
    if (manual === row) manual = undefined;
  };
  // A done row that has no start number of its own waits for the recorded
  // one, so it reads the same as the history will give it after a reload.
  const showDone = (row: CompactionRow, completedAtMs?: number, after?: () => void) => {
    const emit = () => {
      show(row, {
        phase: 'done',
        preTokens: row.preTokens ?? recordedTokens,
        postTokens: row.postTokens,
        durationMs: row.startedAtMs !== undefined && completedAtMs !== undefined ? completedAtMs - row.startedAtMs : undefined,
      });
      after?.();
    };
    if (row.preTokens !== undefined || !recordedRead || recordedKnown) {
      emit();
      return;
    }
    const pending: Promise<void> = recordedRead.then(emit).then(() => {
      if (waiting === pending) waiting = undefined;
    });
    waiting = pending;
  };

  return {
    /** The `/compact` row, shown before Codex is asked for anything. */
    startManual(focus?: string) {
      manual = { id: `codex-compact-${randomUUID()}`, trigger: 'manual', focus };
      open.set(manual.id, manual);
      readRecordedTokens();
      show(manual, { phase: 'running' });
    },

    /** Every `thread/tokenUsage/updated`; the one inside a compaction is its result. */
    updateUsage(contextUsage: unknown) {
      usage = summarizeCodexTokenUsage(contextUsage) ?? usage;
      if (current && usage) current.postTokens = usage.used;
    },

    /** A `contextCompaction` item started: the `/compact` one when `manualTurn`, else an auto one. */
    itemStarted(itemId: string, startedAtMs: unknown, manualTurn: boolean) {
      const row: CompactionRow = manualTurn && manual ? manual : { id: itemId, trigger: 'auto' };
      row.startedAtMs = typeof startedAtMs === 'number' ? startedAtMs : undefined;
      row.preTokens = usage?.used;
      if (!usage) readRecordedTokens();
      current = row;
      if (!open.has(row.id)) {
        open.set(row.id, row);
        show(row, { phase: 'running' });
      }
    },

    itemCompleted(completedAtMs: unknown) {
      const row = current;
      if (!row) return;
      close(row);
      // The token usage display moves as soon as the compaction ends, not at the turn's end.
      const tokenBudget = row.postTokens !== undefined ? usage : null;
      showDone(row, typeof completedAtMs === 'number' ? completedAtMs : undefined, () => {
        if (tokenBudget) send(createNormalizedMessage({ kind: 'status', text: 'token_budget', tokenBudget, sessionId, provider: 'codex' }));
      });
    },

    /** Ends every row still open: done without an `error`, else cancelled or failed with it. */
    endAll(error?: string) {
      for (const row of [...open.values()]) {
        close(row);
        if (error === undefined) showDone(row);
        else show(row, { phase: 'failed', error });
      }
    },

    /** Settles once every done row is shown; undefined when none is waiting. */
    idle(): Promise<void> | undefined {
      return waiting;
    },
  };
}
