import { describeCompaction, readCompactFocus } from '@/modules/providers/list/codex/codex-compaction.js';
import { summarizeCodexTokenUsage } from '@/modules/providers/services/provider-token-usage.service.js';
import type { AnyRecord, CompactionInfo } from '@/shared/types.js';
import { readObjectRecord } from '@/shared/utils.js';

/**
 * Fork-owned: the compactions a Codex rollout records, read back as the rows
 * the live run showed (see codex-compaction.ts). The chat drops a live row once
 * history holds the same text in the same turn, so each number is taken from
 * where the live run takes it.
 *
 * - An `item_completed` `ContextCompaction` is one row: `manual` in a turn that
 *   holds no user message (a `/compact`), `auto` in one that does.
 * - Tokens before: the last `token_count` before the `compacted` row Codex
 *   writes once it has the summary; after: the `token_count` between that row
 *   and the completion. Duration: the completion's outer `started_at_ms` /
 *   `completed_at_ms`.
 * - A user message with a `<compact_focus>` pair whose turn completed and is
 *   followed directly by a compaction-only turn is the message `/compact <focus>`
 *   sent. It and the reply text of its turn are hidden, and its focus goes on
 *   the row; the rest of that turn (commands, question cards) stays. A focus
 *   turn that was stopped or failed never led to its compaction, so a
 *   `/compact` sent after it does not take its focus.
 *
 * Used by the Codex sessions reader: `observe` sees each rollout row after the
 * turn tracker has, `finish` takes the rows read.
 */
export function createCodexCompactionHistory(messages: AnyRecord[]) {
  /** The turn each row was read in. */
  const turnOf = new WeakMap<AnyRecord, string>();
  const turnOrder: string[] = [];
  const seenTurns = new Set<string>();
  const compactions: AnyRecord[] = [];
  const completedTurns = new Set<string>();
  const stoppedTurns = new Set<string>();
  let turn = '';
  let lastTokens: number | undefined;
  /** Tokens around the compaction whose `compacted` row was read last. */
  let around: { before?: number; after?: number } | undefined;

  // The reader only appends or removes rows, so the untagged ones are the end of the list.
  const tagNewRows = () => {
    for (let index = messages.length - 1; index >= 0 && !turnOf.has(messages[index]); index -= 1) {
      turnOf.set(messages[index], turn);
    }
  };

  return {
    observe(entryType: unknown, payload: AnyRecord, timestamp: string, turnId: string | undefined): void {
      // What the previous rollout row produced belongs to the turn it was read in.
      tagNewRows();
      turn = turnId ?? '';
      if (turn && !seenTurns.has(turn)) {
        seenTurns.add(turn);
        turnOrder.push(turn);
      }

      if (entryType === 'compacted') {
        around = { before: lastTokens };
        return;
      }
      if (entryType !== 'event_msg') return;
      if (payload.type === 'task_complete') {
        completedTurns.add(turn);
        return;
      }
      if (payload.type === 'turn_aborted' || payload.type === 'error') {
        stoppedTurns.add(turn);
        return;
      }
      if (payload.type === 'token_count') {
        const used = summarizeCodexTokenUsage(payload.info)?.used;
        if (used !== undefined) {
          lastTokens = used;
          if (around) around.after = used;
        }
        return;
      }
      const item = readObjectRecord(payload.item);
      if (payload.type !== 'item_completed' || item?.type !== 'ContextCompaction') return;

      const { started_at_ms: startedAtMs, completed_at_ms: completedAtMs } = payload;
      const row: AnyRecord = {
        type: 'assistant',
        uuid: typeof item.id === 'string' ? item.id : undefined,
        timestamp,
        message: { role: 'assistant', content: '' },
        compact: {
          phase: 'done',
          preTokens: around?.before,
          postTokens: around?.after,
          durationMs: typeof startedAtMs === 'number' && typeof completedAtMs === 'number' ? completedAtMs - startedAtMs : undefined,
        },
      };
      around = undefined;
      messages.push(row);
      turnOf.set(row, turn);
      compactions.push(row);
    },

    /** Words each row once its turn is known, and drops the focus messages and their replies. */
    finish(): AnyRecord[] {
      for (const row of messages) {
        if (!turnOf.has(row)) turnOf.set(row, turn);
      }
      const usersOf = new Map<string, AnyRecord[]>();
      for (const row of messages) {
        if (row.type !== 'user') continue;
        const rowTurn = turnOf.get(row) ?? '';
        const users = usersOf.get(rowTurn) ?? [];
        users.push(row);
        usersOf.set(rowTurn, users);
      }

      const hidden = new Set<AnyRecord>();
      for (const row of compactions) {
        const rowTurn = turnOf.get(row) ?? '';
        const manual = !usersOf.has(rowTurn);
        let focus: string | null = null;
        if (manual) {
          const focusTurn = turnOrder[turnOrder.indexOf(rowTurn) - 1];
          const message = completedTurns.has(focusTurn) && !stoppedTurns.has(focusTurn)
            ? usersOf.get(focusTurn)?.find((user) => readCompactFocus(String(user.message?.content ?? '')) !== null)
            : undefined;
          if (message) {
            focus = readCompactFocus(String(message.message.content));
            hidden.add(message);
            for (const other of messages) {
              if (other.type === 'assistant' && !other.compact && turnOf.get(other) === focusTurn) hidden.add(other);
            }
          }
        }
        const compact: CompactionInfo = { ...row.compact, trigger: manual ? 'manual' : 'auto', ...(focus ? { focus } : {}) };
        row.compact = compact;
        row.message.content = describeCompaction(compact);
      }
      return hidden.size > 0 ? messages.filter((row) => !hidden.has(row)) : messages;
    },
  };
}
