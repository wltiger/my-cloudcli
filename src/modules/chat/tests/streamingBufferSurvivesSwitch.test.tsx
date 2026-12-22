import assert from 'node:assert/strict';

import { act, render } from '@testing-library/react';
import type { MutableRefObject } from 'react';
import { test, vi } from 'vitest';

import '@/modules/i18n';
import type { Project, ProjectSession } from '@/shared/types';

/**
 * Fork entry 35: a session switch cancels pending flushes but keeps each
 * session's streamed text. `updateStreaming` replaces the streamed row's
 * content, so a session switched away from mid-stream would otherwise have its
 * row cut down to the text that arrived after the switch. Upstream's #2009
 * clears the buffers here; the fork keeps them, so a merge can bring the clear
 * back without any type error.
 */

const harness = vi.hoisted(() => ({
  resetStreamingState: undefined as (() => void) | undefined,
  streamTimersRef: undefined as MutableRefObject<Map<string, number>> | undefined,
  accumulatedStreamsRef: undefined as MutableRefObject<Map<string, string>> | undefined,
}));

vi.mock('@/modules/chat/composer/useScheduledMessages', () => ({
  useScheduledMessages: () => ({ scheduledMessages: [], schedule: async () => true, cancel: async () => false }),
}));
vi.mock('@/shared/context/WebSocketContext', () => ({
  useWebSocket: () => ({ subscribe: () => () => {} }),
}));
vi.mock('@/shared/context/SessionProtectionContext', () => ({
  useProcessingSessions: () => new Map(),
  useBackgroundWorkSessionIds: () => new Set<string>(),
  useSessionProtectionActions: () => ({
    markSessionProcessing: () => {},
    markSessionIdle: () => {},
    markSessionBackground: () => {},
    getSessionActivity: () => null,
  }),
}));
vi.mock('@/modules/task-master', () => ({
  useTasksSettings: () => ({ tasksEnabled: false, isTaskMasterInstalled: false }),
}));
vi.mock('@/modules/command-palette', () => ({ usePaletteOpsRegister: () => {} }));
vi.mock('@/modules/chat/hooks/useChatProviderState', () => ({
  useChatProviderState: () => ({ provider: 'claude', pendingPermissionRequests: [] }),
}));
vi.mock('@/modules/chat/hooks/useChatSessionState', () => ({
  useChatSessionState: ({ resetStreamingState }: { resetStreamingState: () => void }) => {
    harness.resetStreamingState = resetStreamingState;
    return {
      chatMessages: [],
      currentSessionId: 'session-a',
      setCurrentSessionId: () => {},
      requestLatestMessages: async () => {},
    };
  },
}));
vi.mock('@/modules/chat/hooks/useChatRealtimeHandlers', () => ({
  useChatRealtimeHandlers: (args: {
    streamTimersRef: MutableRefObject<Map<string, number>>;
    accumulatedStreamsRef: MutableRefObject<Map<string, string>>;
  }) => {
    harness.streamTimersRef = args.streamTimersRef;
    harness.accumulatedStreamsRef = args.accumulatedStreamsRef;
  },
}));
vi.mock('@/modules/chat/hooks/useChatComposerState', () => ({
  useChatComposerState: () => ({ input: '', setInput: () => {}, textareaRef: { current: null } }),
}));
vi.mock('@/modules/chat/hooks/useSessionStore', () => ({ useSessionStore: () => ({}) }));
vi.mock('@/modules/chat/transcript/ChatMessagesPane', () => ({ default: () => null }));
vi.mock('@/modules/chat/composer/ChatComposer', () => ({ default: () => null }));
vi.mock('@/modules/chat/modals/CommandResultModal', () => ({ default: () => null }));

const { default: ChatInterface } = await import('@/modules/chat/ChatInterface');

const project: Project = { projectId: 'p1', displayName: 'repo', fullPath: '/work/repo', path: '/work/repo' };
const session: ProjectSession = { id: 'session-a', provider: 'claude' };

test('a session switch cancels pending flushes but keeps each session\'s streamed text', () => {
  render(<ChatInterface isActive selectedProject={project} selectedSession={session} ws={null} sendMessage={() => {}} />);

  const flush = vi.fn();
  harness.accumulatedStreamsRef!.current.set('session-b', 'Hello, wor');
  harness.streamTimersRef!.current.set('session-b', window.setTimeout(flush, 100));

  act(() => { harness.resetStreamingState!(); });

  assert.equal(harness.streamTimersRef!.current.size, 0);
  assert.equal(harness.accumulatedStreamsRef!.current.get('session-b'), 'Hello, wor');
});
