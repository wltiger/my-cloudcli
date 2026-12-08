import assert from 'node:assert/strict';

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import { useChatComposerState } from '@/modules/chat/hooks/useChatComposerState';
import { notifyBackgroundWorkRefused, notifyCodexWriterRefused } from '@/modules/chat/utils/backgroundWorkRefusal';
import { readDraftText, resetChatDrafts, writeDraftText } from '@/shared/chatDrafts';
import type { ChatMessage, PermissionMode, Project, SessionActivityMap } from '@/shared/types';

/**
 * Upstream #1932 lets the composer switch to the routed session's draft before
 * that session is bound. The fork's own paths that put a message back into the
 * composer (a refused send, a Codex writer conflict, a failed steer) and the
 * Compact button must follow the draft, not only the bound session: while the
 * route already names B and A is still bound, A's message belongs in A's draft,
 * never in B's composer (fork entries 22, 31 and 44).
 */

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one' };
const A = 'session-1';
const B = 'session-2';
const UPLOADED = { name: 'notes.txt', path: '/uploads/notes.txt', mimeType: 'text/plain', size: 5 };

const backgroundInA: SessionActivityMap = new Map([[
  A,
  {
    statusText: null,
    canInterrupt: false,
    startedAt: 1,
    background: true,
    tasks: [{ taskId: 'a1', toolUseId: 'toolu_agent', taskType: 'local_agent', description: 'Survey the repo', startedAt: 1 }],
  },
]]);

let queueFails = false;

type Props = { routeSessionId: string | null; isLoading: boolean };

const render = (processingSessions: SessionActivityMap = new Map(), initial: Partial<Props> = {}) => {
  const sent: Array<Record<string, unknown>> = [];
  const messages: ChatMessage[] = [];
  const view = renderHook(
    ({ routeSessionId, isLoading }: Props) => useChatComposerState({
      selectedProject: PROJECT,
      selectedSession: { id: A },
      currentSessionId: A,
      routeSessionId,
      provider: 'claude',
      permissionMode: 'default',
      cyclePermissionMode: () => undefined,
      resolvePermissionModeForProvider: () => 'default' as PermissionMode,
      currentProviderModel: 'test-model',
      currentProviderEffort: 'medium',
      currentProviderSupportsCompact: true,
      currentProviderSupportsClear: true,
      isLoading,
      supportsSteering: true,
      processingSessions,
      canAbortSession: false,
      tokenBudget: null,
      sendMessage: (message) => { sent.push(message as Record<string, unknown>); },
      scrollToBottom: () => undefined,
      addMessage: (message) => { messages.push(message); },
      setIsUserScrolledUp: () => undefined,
      setPendingPermissionRequests: () => undefined,
    }),
    { initialProps: { routeSessionId: null, isLoading: false, ...initial } },
  );
  return { view, sent, messages };
};

type View = ReturnType<typeof render>['view'];

const typeAndSubmit = async (view: View, text: string, files: File[] = []) => {
  await act(async () => {
    view.result.current.setInput(text);
    view.result.current.setAttachedFiles(files);
  });
  await act(async () => {
    await view.result.current.handleSubmit({ preventDefault: () => undefined } as never);
  });
};

/** The route moves to B, which already has a draft, while A stays bound. */
const routeToB = (view: View, isLoading = false) => {
  writeDraftText(B, 'typed in B');
  view.rerender({ routeSessionId: B, isLoading });
};

beforeEach(() => {
  queueFails = false;
  resetChatDrafts();
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url);
    if (path.includes('/api/assets/files')) {
      return new Response(JSON.stringify({ attachments: [UPLOADED] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (path.includes('/api/user/drafts/queued-message') && init?.method === 'POST') {
      if (queueFails) {
        return new Response(JSON.stringify({ error: { message: 'queue unavailable' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
      }
      const { queuedMessage } = JSON.parse(String(init.body)) as { queuedMessage: unknown };
      return new Response(JSON.stringify({ success: true, queuedMessage, appended: false }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetChatDrafts();
  localStorage.clear();
  sessionStorage.clear();
});

const queuePosts = () => vi.mocked(fetch).mock.calls.filter(([url, init]) => (
  String(url).includes('/api/user/drafts/queued-message') && init?.method === 'POST'
));

/** Sends "hello" with a file in A, has the server refuse it, and waits for the dialog. */
const refusedWithFile = async () => {
  const rendered = render(backgroundInA);
  await typeAndSubmit(rendered.view, 'hello', [new File(['notes'], 'notes.txt', { type: 'text/plain' })]);
  await act(async () => { notifyBackgroundWorkRefused(A); });
  await waitFor(() => assert.notEqual(rendered.view.result.current.backgroundSendPrompt, null));
  assert.equal(rendered.view.result.current.input, 'hello', 'the refusal put the message back first');
  return rendered;
};

test('a refused send queued from the dialog leaves the composer: text and file', async () => {
  const { view } = await refusedWithFile();

  await act(async () => { view.result.current.resolveBackgroundSendPrompt('queue'); });

  await waitFor(() => assert.equal(queuePosts().length, 1));
  await waitFor(() => assert.equal(view.result.current.input, ''));
  assert.equal(view.result.current.attachedFiles.length, 0);
});

test('a refused send whose queue request fails is back in the composer once, text and file', async () => {
  const { view, messages } = await refusedWithFile();
  queueFails = true;

  await act(async () => { view.result.current.resolveBackgroundSendPrompt('queue'); });

  await waitFor(() => assert.equal(messages.at(-1)?.type, 'error'));
  assert.equal(queuePosts().length, 1, 'the queue request was made');
  assert.equal(view.result.current.input, 'hello', 'not doubled');
  assert.equal(view.result.current.attachedFiles.length, 1, 'its file is back once, not twice');
  assert.equal(readDraftText(A), 'hello');
});

test('Send anyway after the route moved to B while the dialog was open takes A\'s file and edit back out of the composer', async () => {
  const { view, sent } = render(backgroundInA);
  await act(async () => {
    view.result.current.beginEditMessage({ type: 'user', content: 'hello', transcriptAnchorId: 'anchor-7', timestamp: new Date() } as never);
  });
  await typeAndSubmit(view, 'hello again', [new File(['notes'], 'notes.txt', { type: 'text/plain' })]);
  await act(async () => { notifyBackgroundWorkRefused(A); });
  await waitFor(() => assert.notEqual(view.result.current.backgroundSendPrompt, null));
  assert.equal(view.result.current.editingAnchorId, 'anchor-7');
  routeToB(view);
  await waitFor(() => assert.equal(view.result.current.input, 'typed in B'));

  await act(async () => { view.result.current.resolveBackgroundSendPrompt('send'); });

  const resent = sent.at(-1) as { type?: string; sessionId?: string; anchorId?: string; interruptBackground?: boolean };
  assert.deepEqual([resent.type, resent.sessionId, resent.anchorId, resent.interruptBackground], ['chat.edit-send', A, 'anchor-7', true]);
  assert.equal(view.result.current.attachedFiles.length, 0, 'A\'s file does not ride along with B\'s next send');
  assert.equal(view.result.current.editingAnchorId, null, 'B\'s next send is not an edit of A\'s message');
  assert.equal(view.result.current.input, 'typed in B');
  assert.equal(readDraftText(B), 'typed in B');
});

test('a refusal for A arriving while the route already shows B leaves B alone and keeps the message in A', async () => {
  const { view } = render(backgroundInA);
  await typeAndSubmit(view, 'hello');
  routeToB(view);
  await waitFor(() => assert.equal(view.result.current.input, 'typed in B'));

  await act(async () => { notifyBackgroundWorkRefused(A); });

  assert.equal(view.result.current.backgroundSendPrompt, null, 'no dialog over a composer that shows B');
  assert.equal(view.result.current.input, 'typed in B');
  assert.equal(readDraftText(B), 'typed in B');
  assert.equal(readDraftText(A), 'hello');
});

test('a Codex writer conflict for A arriving while the route shows B goes into A\'s draft', async () => {
  const { view } = render();
  await typeAndSubmit(view, 'original send');
  routeToB(view);
  await waitFor(() => assert.equal(view.result.current.input, 'typed in B'));

  await act(async () => { notifyCodexWriterRefused(A); });

  assert.equal(view.result.current.input, 'typed in B');
  assert.equal(readDraftText(B), 'typed in B');
  assert.equal(readDraftText(A), 'original send');
});

test('a failed steer for A arriving while the route shows B goes into A\'s draft', async () => {
  const { view, sent } = render(new Map(), { isLoading: true });
  await act(async () => { view.result.current.setInput('use the other file'); });
  await act(async () => { await view.result.current.handleSendMenuChoice('steer'); });
  const messageId = String(sent.find((frame) => frame.type === 'chat.steer')?.messageId);
  routeToB(view, true);
  await waitFor(() => assert.equal(view.result.current.input, 'typed in B'));

  act(() => view.result.current.handleSteerOutcome(A, messageId, 'failed'));

  assert.equal(view.result.current.input, 'typed in B');
  assert.equal(readDraftText(B), 'typed in B');
  assert.equal(readDraftText(A), 'use the other file');
});

test('Compact while the routed session is unresolved keeps the draft and sends nothing', async () => {
  const { view, sent, messages } = render();
  routeToB(view);
  await waitFor(() => assert.equal(view.result.current.input, 'typed in B'));

  await act(async () => {
    view.result.current.triggerCompact();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  assert.equal(view.result.current.input, 'typed in B');
  assert.equal(sent.length, 0);
  assert.equal(messages.at(-1)?.type, 'error', 'the user is told why');
});
