import assert from 'node:assert/strict';

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import { useChatComposerState } from '@/modules/chat/hooks/useChatComposerState';
import { resetChatDrafts } from '@/shared/chatDrafts';
import type { ChatMessage, LLMProvider, PermissionMode, Project, ProjectSession } from '@/shared/types';

/**
 * Fork entry 22: `/compact` through the composer, for Claude and Codex alike.
 *
 * - The menu entry needs a session as well as the capability: a chat that has
 *   not started has nothing to compact. A typed `/compact` there is refused
 *   rather than sent, since sending it would create a session just to run it.
 * - A `/compact` gets no optimistic bubble: the compaction row the provider
 *   sends is its record, live and after a reload.
 * - While a turn runs it waits in the queue like any slash command.
 */

type StoredQueued = { content: string; options?: Record<string, unknown>; attachments: unknown[]; waitFor?: string };

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one' };
const SESSION: ProjectSession = { id: 'session-1' };

let queued: Map<string, StoredQueued>;
let fetchMock: ReturnType<typeof vi.fn>;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

// The session gateway and the queue endpoints, as the server implements them.
const fakeServer = async (url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const path = String(url);
  const method = init?.method ?? 'GET';
  const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};
  const scope = String(body.scope ?? '');

  if (path === '/api/providers/sessions' && method === 'POST') {
    return json({ success: true, data: { sessionId: 'session-created' } }, 201);
  }
  if (path.endsWith('/api/user/drafts/queued-message')) {
    if (method === 'POST') {
      const message = body.queuedMessage as StoredQueued;
      const waiting = queued.get(scope);
      if (waiting && (waiting.content.trimStart().startsWith('/') || message.content.trimStart().startsWith('/'))) {
        return json({
          success: false,
          error: { code: 'QUEUED_MESSAGE_NOT_COMBINABLE', message: 'A slash command runs as a turn of its own' },
        }, 409);
      }
      const queuedMessage = waiting
        ? { ...waiting, content: `${waiting.content}\n\n${message.content}` }
        : { content: message.content, options: message.options, attachments: message.attachments ?? [], waitFor: message.waitFor };
      queued.set(scope, queuedMessage);
      return json({ success: true, queuedMessage, appended: Boolean(waiting) });
    }
    if (method === 'DELETE') {
      queued.delete(scope);
      return json({ success: true });
    }
  }
  if (path.endsWith('/api/user/drafts') && method === 'GET') {
    return json({
      success: true,
      drafts: [...queued].map(([draftScope, queuedMessage]) => ({ scope: draftScope, text: '', queuedMessage })),
    });
  }
  return json([]);
};

type Props = { session: ProjectSession | null; isLoading: boolean };

const render = (
  provider: LLMProvider,
  // `null`: the capabilities request has not answered (or failed), so it is not known yet.
  { session = SESSION, isLoading = false, supportsCompact = true }: Partial<Props> & { supportsCompact?: boolean | null } = {},
) => {
  const sent: Array<Record<string, unknown>> = [];
  const added: ChatMessage[] = [];
  const view = renderHook(
    (props: Props) => useChatComposerState({
      selectedProject: PROJECT,
      selectedSession: props.session,
      currentSessionId: props.session?.id ?? null,
      provider,
      permissionMode: 'default',
      cyclePermissionMode: () => undefined,
      resolvePermissionModeForProvider: () => 'default' as PermissionMode,
      currentProviderModel: 'model-1',
      currentProviderEffort: 'medium',
      currentProviderSupportsCompact: supportsCompact,
      isLoading: props.isLoading,
      canAbortSession: props.isLoading,
      tokenBudget: null,
      sendMessage: (message) => { sent.push(message as Record<string, unknown>); },
      supportsSteering: true,
      onSessionEstablished: () => undefined,
      scrollToBottom: () => undefined,
      addMessage: (message) => { added.push(message); },
      setIsUserScrolledUp: () => undefined,
      setPendingPermissionRequests: () => undefined,
    }),
    { initialProps: { session, isLoading } },
  );
  return {
    view,
    sent,
    frames: (type: string) => sent.filter((frame) => frame.type === type),
    bubbles: () => added.filter((message) => message.type === 'user'),
    errors: () => added.filter((message) => message.type === 'error'),
  };
};

type View = ReturnType<typeof render>['view'];

/** Types the text and presses Enter. */
const submit = async (view: View, text: string) => {
  await act(async () => { view.result.current.setInput(text); });
  await act(async () => {
    await view.result.current.handleSubmit({ preventDefault: () => undefined } as never);
  });
};

/** The token usage panel's Compact button; it submits on the next tick. */
const clickCompactButton = async (view: View) => {
  await act(async () => {
    view.result.current.triggerCompact();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};

const sessionCreations = () => fetchMock.mock.calls
  .filter(([url, init]) => String(url) === '/api/providers/sessions' && (init as RequestInit | undefined)?.method === 'POST');

const menuNames = (view: View) => view.result.current.filteredCommands.map((command) => command.name);

beforeEach(async () => {
  queued = new Map();
  resetChatDrafts();
  localStorage.clear();
  fetchMock = vi.fn(fakeServer);
  vi.stubGlobal('fetch', fetchMock);
  await i18n.changeLanguage('en');
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetChatDrafts();
  localStorage.clear();
});

describe.each(['claude', 'codex'] as const)('%s: the /compact menu entry', (provider) => {
  test('is offered once the chat has a session, and not before', async () => {
    const { view } = render(provider, { session: null });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

    assert.equal(view.result.current.slashCommandsCount, 0, 'a chat with no session has nothing to compact');

    view.rerender({ session: SESSION, isLoading: false });

    await waitFor(() => assert.deepEqual(menuNames(view), ['/compact']));
  });

  test('stays hidden for a provider that cannot compact, session or not', async () => {
    const { view } = render(provider, { supportsCompact: false });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

    assert.equal(view.result.current.slashCommandsCount, 0);
  });
});

describe.each(['claude', 'codex'] as const)('%s: a typed /compact in a chat with no session', (provider) => {
  test('is refused with a notice: no session is created and nothing is sent', async () => {
    const { view, frames, bubbles, errors } = render(provider, { session: null });

    await submit(view, '/compact keep the API schema');

    assert.equal(sessionCreations().length, 0, 'no session is created to run it');
    assert.equal(frames('chat.send').length, 0);
    assert.equal(bubbles().length, 0);
    assert.equal(errors().length, 1);
    assert.equal(errors()[0]?.content, 'Compact needs an existing chat; this one has not started yet.');
    assert.equal(view.result.current.input, '/compact keep the API schema', 'the text stays in the composer');
  });

  test('an ordinary first message still starts the chat', async () => {
    const { view, frames } = render(provider, { session: null });

    await submit(view, 'hello');

    assert.equal(sessionCreations().length, 1);
    assert.deepEqual(frames('chat.send').map((frame) => [frame.sessionId, frame.content]), [['session-created', 'hello']]);
  });

  test('is refused the same way while the provider\'s capabilities have not loaded', async () => {
    // Unknown is not "unsupported": this may well be a provider that compacts,
    // and sending would create an empty session the server then refuses.
    const { view, frames, bubbles, errors } = render(provider, { session: null, supportsCompact: null });

    await submit(view, '/compact keep the API schema');

    assert.equal(sessionCreations().length, 0, 'no session is created to run it');
    assert.equal(frames('chat.send').length, 0);
    assert.equal(bubbles().length, 0);
    assert.equal(errors().length, 1);
    assert.equal(errors()[0]?.content, 'Compact needs an existing chat; this one has not started yet.');
    assert.equal(view.result.current.input, '/compact keep the API schema', 'the text stays in the composer');
  });
});

test('while the capabilities have not loaded, the menu offers no /compact even in a session', async () => {
  const { view } = render('codex', { supportsCompact: null });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

  assert.equal(view.result.current.slashCommandsCount, 0);
});

test('a provider known not to compact sends a first /compact as an ordinary message', async () => {
  const { view, frames, errors } = render('cursor', { session: null, supportsCompact: false });

  await submit(view, '/compact');

  assert.equal(sessionCreations().length, 1);
  assert.deepEqual(frames('chat.send').map((frame) => [frame.sessionId, frame.content]), [['session-created', '/compact']]);
  assert.equal(errors().length, 0);
});

describe.each(['claude', 'codex'] as const)('%s: a /compact sent in a session', (provider) => {
  test('reaches the provider verbatim with no bubble of its own, with or without a focus', async () => {
    const { view, frames, bubbles } = render(provider);

    await submit(view, '/compact');
    await submit(view, '/compact keep the API schema\nand the migration plan');

    assert.deepEqual(frames('chat.send').map((frame) => frame.content), [
      '/compact',
      '/compact keep the API schema\nand the migration plan',
    ]);
    assert.equal(bubbles().length, 0, 'the compaction row is its record');
    assert.equal(view.result.current.input, '');
  });

  test('the Compact button sends exactly one /compact, with no bubble', async () => {
    const { view, frames, bubbles } = render(provider);

    await clickCompactButton(view);

    assert.deepEqual(frames('chat.send').map((frame) => frame.content), ['/compact']);
    assert.equal(bubbles().length, 0);
  });

  test('an ordinary message, or one that only starts with the word, still gets its bubble', async () => {
    const { view, bubbles } = render(provider);

    await submit(view, 'hello');
    await submit(view, '/compacted-notes');

    assert.deepEqual(bubbles().map((message) => message.content), ['hello', '/compacted-notes']);
  });
});

test('a provider that cannot compact sends /compact as an ordinary message, bubble included', async () => {
  // It reaches the model as text and is written to history as a user message,
  // so hiding it live would only make live and history disagree.
  const { view, frames, bubbles } = render('cursor', { supportsCompact: false });

  await submit(view, '/compact');

  assert.deepEqual(frames('chat.send').map((frame) => frame.content), ['/compact']);
  assert.deepEqual(bubbles().map((message) => message.content), ['/compact']);
});

describe('codex: /compact while a turn runs', () => {
  test('typed, it waits in the queue for the turn to end: no steer, no send, no bubble', async () => {
    const { view, frames, bubbles } = render('codex', { isLoading: true });
    await submit(view, '/compact');

    assert.equal(frames('chat.steer').length, 0);
    assert.equal(frames('chat.send').length, 0);
    assert.equal(bubbles().length, 0);
    assert.equal(queued.get('session-1')?.content, '/compact');
    assert.equal(queued.get('session-1')?.waitFor, 'turn');
  });

  test('clicked, it waits in the queue the same way', async () => {
    const { view, frames } = render('codex', { isLoading: true });
    await clickCompactButton(view);

    assert.equal(frames('chat.steer').length, 0);
    assert.equal(frames('chat.send').length, 0);
    assert.equal(queued.get('session-1')?.content, '/compact');
    assert.equal(queued.get('session-1')?.waitFor, 'turn');
  });

  test('Steer from the send menu queues it too', async () => {
    const { view, frames } = render('codex', { isLoading: true });
    await act(async () => { view.result.current.setInput('/compact keep the API schema'); });
    await act(async () => { await view.result.current.handleSendMenuChoice('steer'); });

    assert.equal(frames('chat.steer').length, 0);
    assert.equal(queued.get('session-1')?.content, '/compact keep the API schema');
  });

  test('editing the queued card puts /compact back into the composer and takes it off the queue', async () => {
    const { view } = render('codex', { isLoading: true });
    await submit(view, '/compact');
    await waitFor(() => assert.equal(view.result.current.queuedDraft?.content, '/compact'));

    await act(async () => { view.result.current.editQueuedDraft(); });

    assert.equal(view.result.current.input, '/compact');
    assert.equal(view.result.current.queuedDraft, null);
    await waitFor(() => assert.equal(queued.get('session-1'), undefined, 'nothing is left for the dispatcher to send'));
  });

  test('deleting the queued card takes /compact off the queue', async () => {
    const { view } = render('codex', { isLoading: true });
    await submit(view, '/compact');
    await waitFor(() => assert.equal(view.result.current.queuedDraft?.content, '/compact'));

    await act(async () => { view.result.current.deleteQueuedDraft(); });

    assert.equal(view.result.current.queuedDraft, null);
    await waitFor(() => assert.equal(queued.get('session-1'), undefined));
  });

  test('a message queued after a waiting /compact is refused and stays in the composer', async () => {
    const { view, errors } = render('codex', { isLoading: true });
    await submit(view, '/compact');

    await submit(view, 'then run the tests');

    assert.equal(queued.get('session-1')?.content, '/compact', 'the queued /compact is left alone');
    assert.equal(view.result.current.input, 'then run the tests');
    assert.equal(errors().length, 1);
    assert.equal(errors()[0]?.content, i18n.t('chat:input.queue.notCombinable'));
  });
});
