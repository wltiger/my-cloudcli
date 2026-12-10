import assert from 'node:assert/strict';

import React from 'react';
import { act, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, test, vi } from 'vitest';

import '@/modules/i18n';
import { normalizedToChatMessages } from '@/modules/chat/hooks/useChatMessages';
import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import type { ChatMessage, NormalizedMessage } from '@/shared/types';

/**
 * Fork entry 22, the Codex half: how a compaction row the Codex runtime sends
 * reaches the screen.
 *
 * - Its running row and its final row share one id, and rows of the focus turn
 *   can arrive in between, so the final row has to replace the running one
 *   wherever it stands, not only when it is directly above.
 * - After the run the history refresh brings the same row back under another
 *   id. A `/compact` has no bubble, so that row sits in the previous user
 *   message's turn; it must still read as the live row's echo, not a second row.
 * - The row draws its text as sent: Codex has no summary to fold into it.
 */

const sessionMessages = vi.fn();

vi.mock('@/shared/api', () => ({
  api: {
    providers: {
      sessionMessages: (...args: unknown[]) => sessionMessages(...args),
    },
  },
}));

const at = (second: number) => `2026-12-10T10:00:${String(second).padStart(2, '0')}.000Z`;

const row = (id: string, second: number, fields: Partial<NormalizedMessage>): NormalizedMessage => ({
  id,
  sessionId: 'session-1',
  timestamp: at(second),
  provider: 'codex',
  kind: 'text',
  role: 'assistant',
  ...fields,
} as NormalizedMessage);

const DONE_TEXT = 'Compacted · manual · 23k → 26k tokens · 2s · focus: keep the API schema';

const running = (id: string, second: number) => row(id, second, {
  content: 'Compacting conversation…',
  compact: { phase: 'running', trigger: 'manual' },
});
const done = (id: string, second: number) => row(id, second, {
  content: DONE_TEXT,
  compact: { phase: 'done', trigger: 'manual', preTokens: 23_000, postTokens: 26_000, durationMs: 1_600 },
});
const toolRow = (second: number) => row('call-1', second, {
  kind: 'tool_use',
  toolId: 'call-1',
  toolName: 'Bash',
  toolInput: { command: 'git status' },
});

// The conversation before the `/compact`: one turn, already on disk.
const EARLIER = [
  row('u1', 1, { role: 'user', content: 'add the endpoint' }),
  row('a1', 2, { content: 'Done: the endpoint is in.' }),
];

let history: NormalizedMessage[] = EARLIER;

beforeEach(() => {
  history = EARLIER;
  sessionMessages.mockReset();
  sessionMessages.mockImplementation(async () => ({
    ok: true,
    json: async () => ({ data: { messages: history, total: history.length, hasMore: false } }),
  }));
});

afterEach(() => {
  vi.resetModules();
});

async function loadedStore() {
  const { useSessionStore } = await import('@/modules/chat/hooks/useSessionStore');
  const view = renderHook(() => useSessionStore());
  await act(async () => {
    await view.result.current.fetchFromServer('session-1', { limit: 20, offset: 0 });
  });
  return view;
}

const compactionRows = (messages: ChatMessage[]) => messages.filter((message) => message.compact);

describe('a Codex compaction row in the chat', () => {
  test('the final row replaces its running row even with focus-turn rows in between', async () => {
    const { result } = await loadedStore();

    act(() => {
      result.current.appendRealtime('session-1', running('codex-compact-1', 10));
      result.current.appendRealtime('session-1', toolRow(11));
    });
    assert.equal(compactionRows(normalizedToChatMessages(result.current.getMessages('session-1')))[0]?.compact?.phase, 'running');

    act(() => {
      result.current.appendRealtime('session-1', done('codex-compact-1', 13));
    });

    const shown = normalizedToChatMessages(result.current.getMessages('session-1'));
    assert.equal(compactionRows(shown).length, 1, 'one row, not a running row left behind');
    assert.equal(compactionRows(shown)[0]?.content, DONE_TEXT);
    assert.equal(compactionRows(shown)[0]?.compact?.phase, 'done');
    assert.equal(shown.filter((message) => message.isToolUse).length, 1, 'the focus turn\'s tool row stays');
  });

  test('a stopped compaction keeps one row, saying so', async () => {
    const { result } = await loadedStore();

    act(() => {
      result.current.appendRealtime('session-1', running('codex-compact-1', 10));
      result.current.appendRealtime('session-1', toolRow(11));
      result.current.appendRealtime('session-1', row('codex-compact-1', 12, {
        content: 'Compaction cancelled',
        compact: { phase: 'failed', trigger: 'manual', error: 'cancelled' },
      }));
    });

    const rows = compactionRows(normalizedToChatMessages(result.current.getMessages('session-1')));
    assert.deepEqual(rows.map((message) => [message.compact?.phase, message.content]), [['failed', 'Compaction cancelled']]);
  });

  test('the history refresh after the run shows the row once, though it comes back under another id', async () => {
    const { result } = await loadedStore();
    act(() => {
      result.current.appendRealtime('session-1', running('codex-compact-1', 10));
      result.current.appendRealtime('session-1', toolRow(11));
      result.current.appendRealtime('session-1', done('codex-compact-1', 13));
    });

    // The rollout as the history reader returns it: no `/compact` user row and
    // no focus message, so the row sits in the previous user message's turn.
    history = [...EARLIER, toolRow(11), done('rollout-compaction-1', 13)];
    await act(async () => {
      await result.current.refreshLatestFromServer('session-1');
    });

    const shown = normalizedToChatMessages(result.current.getMessages('session-1'));
    assert.deepEqual(compactionRows(shown).map((message) => message.content), [DONE_TEXT]);
    assert.equal(shown.filter((message) => message.isToolUse).length, 1);
    assert.deepEqual(
      result.current.getMessages('session-1').map((message) => message.id),
      ['u1', 'a1', 'call-1', 'rollout-compaction-1'],
      'the live copies gave way to the persisted ones',
    );
    // Pruned as an echo of the persisted row, not merely hidden beside it.
    assert.deepEqual(result.current.getSessionSlot('session-1')?.realtimeMessages, []);
  });

  test('an auto compaction inside a prompted turn is merged the same way', async () => {
    const { result } = await loadedStore();
    const autoDone = (id: string) => row(id, 22, {
      content: 'Compacted · auto · 240k → 31k tokens · 3s',
      compact: { phase: 'done', trigger: 'auto', preTokens: 240_000, postTokens: 31_000, durationMs: 3_000 },
    });
    act(() => {
      result.current.appendRealtime('session-1', row('local_1', 20, { role: 'user', content: 'now the tests' }));
      result.current.appendRealtime('session-1', row('item-7', 21, {
        content: 'Compacting conversation…', compact: { phase: 'running', trigger: 'auto' },
      }));
      result.current.appendRealtime('session-1', autoDone('item-7'));
    });

    history = [...EARLIER, row('u2', 20, { role: 'user', content: 'now the tests' }), autoDone('rollout-compaction-2')];
    await act(async () => {
      await result.current.refreshLatestFromServer('session-1');
    });

    const shown = normalizedToChatMessages(result.current.getMessages('session-1'));
    assert.deepEqual(compactionRows(shown).map((message) => message.content), ['Compacted · auto · 240k → 31k tokens · 3s']);
    assert.equal(shown.filter((message) => message.type === 'user').length, 2);
  });
});

const renderRow = (message: ChatMessage) => render(
  <UiPreferencesProvider>
    <MessageComponent message={message} prevMessage={null} createDiff={() => []} provider="codex" />
  </UiPreferencesProvider>,
);

describe('how a Codex compaction row reads', () => {
  test('a finished row shows its text, focus included, and offers no summary', () => {
    const [message] = normalizedToChatMessages([done('codex-compact-1', 13)]);
    const { container } = renderRow(message);

    assert.ok(container.textContent?.includes(DONE_TEXT), container.textContent ?? '');
    assert.ok(container.textContent?.includes('· focus: keep the API schema'));
    assert.equal(container.querySelector('details'), null, 'Codex keeps its summary encrypted: nothing to unfold');
  });

  test.each([
    [{ phase: 'running' as const }, 'Compacting conversation…'],
    [{ phase: 'failed' as const, error: 'cancelled' }, 'Compaction cancelled'],
    [{ phase: 'failed' as const, error: 'context window exceeded' }, 'Compaction failed: context window exceeded'],
  ])('the %o row reads "%s"', (compact, text) => {
    const [message] = normalizedToChatMessages([row('codex-compact-1', 10, { content: text, compact: { ...compact, trigger: 'manual' } })]);
    const { container } = renderRow(message);

    assert.ok(container.textContent?.includes(text), container.textContent ?? '');
    assert.equal(container.querySelector('details'), null);
  });
});
