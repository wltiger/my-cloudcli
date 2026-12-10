import assert from 'node:assert/strict';

import { render } from '@testing-library/react';
import { beforeEach, describe, test, vi } from 'vitest';

import '@/modules/i18n';
import type { Project, ProjectSession } from '@/shared/types';

/**
 * Fork entry 22: the token usage panel's Compact button, like the `/compact`
 * menu entry, needs a session as well as the capability. A chat that has not
 * started has nothing to compact. This renders ChatInterface with everything
 * else stubbed and reads the `onCompact` the panel is given.
 */

const harness = vi.hoisted(() => ({
  provider: 'codex',
  supportsCompact: true as boolean | null,
  currentSessionId: null as string | null,
  triggerCompact: () => {},
  onCompact: undefined as (() => void) | undefined,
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
  useChatProviderState: () => ({
    provider: harness.provider,
    currentProviderSupportsCompact: harness.supportsCompact,
    pendingPermissionRequests: [],
  }),
}));
vi.mock('@/modules/chat/hooks/useChatSessionState', () => ({
  useChatSessionState: () => ({
    chatMessages: [],
    currentSessionId: harness.currentSessionId,
    setCurrentSessionId: () => {},
    requestLatestMessages: async () => {},
  }),
}));
vi.mock('@/modules/chat/hooks/useChatRealtimeHandlers', () => ({ useChatRealtimeHandlers: () => {} }));
vi.mock('@/modules/chat/hooks/useChatComposerState', () => ({
  useChatComposerState: () => ({ input: '', setInput: () => {}, textareaRef: { current: null }, triggerCompact: harness.triggerCompact }),
}));
vi.mock('@/modules/chat/hooks/useSessionStore', () => ({ useSessionStore: () => ({}) }));
vi.mock('@/modules/chat/transcript/ChatMessagesPane', () => ({ default: () => null }));
vi.mock('@/modules/chat/composer/ChatComposer', () => ({ default: () => null }));
vi.mock('@/modules/chat/modals/CommandResultModal', () => ({
  default: ({ onCompact }: { onCompact?: () => void }) => {
    harness.onCompact = onCompact;
    return null;
  },
}));

const { default: ChatInterface } = await import('@/modules/chat/ChatInterface');

const project: Project = { projectId: 'p1', displayName: 'repo', fullPath: '/work/repo', path: '/work/repo' };

const renderChat = (selectedSession: ProjectSession | null) => render(
  <ChatInterface isActive selectedProject={project} selectedSession={selectedSession} ws={null} sendMessage={() => {}} />,
);

beforeEach(() => {
  harness.supportsCompact = true;
  harness.currentSessionId = null;
  harness.onCompact = undefined;
});

describe.each(['claude', 'codex'])('%s: the Compact button in the token usage panel', (provider) => {
  beforeEach(() => {
    harness.provider = provider;
  });

  test('is not offered in a chat that has no session yet', () => {
    renderChat(null);

    assert.equal(harness.onCompact, undefined);
  });

  test('is offered once the chat has a session', () => {
    renderChat({ id: 'session-a', provider: provider as ProjectSession['provider'] });

    assert.equal(harness.onCompact, harness.triggerCompact);
  });

  test('is offered for a session the chat has just started, before the route has caught up', () => {
    harness.currentSessionId = 'session-new';
    renderChat(null);

    assert.equal(harness.onCompact, harness.triggerCompact);
  });

  test('is not offered when the provider cannot compact', () => {
    harness.supportsCompact = false;
    renderChat({ id: 'session-a', provider: provider as ProjectSession['provider'] });

    assert.equal(harness.onCompact, undefined);
  });

  test('is not offered while the capabilities have not loaded', () => {
    harness.supportsCompact = null;
    renderChat({ id: 'session-a', provider: provider as ProjectSession['provider'] });

    assert.equal(harness.onCompact, undefined);
  });
});
