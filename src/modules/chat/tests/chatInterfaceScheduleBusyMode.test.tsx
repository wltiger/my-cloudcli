import assert from 'node:assert/strict';

import { act, render } from '@testing-library/react';
import { test, vi } from 'vitest';

import '@/modules/i18n';
import type { ScheduleBusyMode } from '@/modules/chat/composer/ScheduleBusyModeToggle';
import type { Project, ProjectSession } from '@/shared/types';

/**
 * Fork entry 31: the schedule popover's busy-mode toggle (interrupt / wait)
 * must reach the server with the scheduled message. ChatInterface's
 * `handleScheduleMessage` is a merge of upstream's route guard and draft
 * handling with the fork's `onBusy` argument, so a later merge can drop it
 * without any type error; this renders ChatInterface with everything else
 * stubbed and checks the option arrives.
 */

const harness = vi.hoisted(() => ({
  schedule: vi.fn(async (_request: { options: { onBusy?: string } }) => true),
  onSchedule: undefined as ((date: Date, onBusy: ScheduleBusyMode) => Promise<void>) | undefined,
}));

vi.mock('@/modules/chat/composer/useScheduledMessages', () => ({
  useScheduledMessages: () => ({ scheduledMessages: [], schedule: harness.schedule, cancel: async () => false }),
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
  useChatSessionState: () => ({
    chatMessages: [],
    currentSessionId: 'session-a',
    setCurrentSessionId: () => {},
    requestLatestMessages: async () => {},
  }),
}));
vi.mock('@/modules/chat/hooks/useChatRealtimeHandlers', () => ({ useChatRealtimeHandlers: () => {} }));
vi.mock('@/modules/chat/hooks/useChatComposerState', () => ({
  useChatComposerState: () => ({ input: 'later', setInput: () => {}, textareaRef: { current: null },
    submitDraftAction: (action: (text: string) => Promise<boolean>) => action('later'),
  }),
}));
vi.mock('@/modules/chat/hooks/useSessionStore', () => ({ useSessionStore: () => ({}) }));
vi.mock('@/modules/chat/transcript/ChatMessagesPane', () => ({ default: () => null }));
vi.mock('@/modules/chat/composer/ChatComposer', () => ({
  default: ({ onScheduleMessage }: { onScheduleMessage: (date: Date, onBusy: ScheduleBusyMode) => Promise<void> }) => {
    harness.onSchedule = onScheduleMessage;
    return null;
  },
}));
vi.mock('@/modules/chat/modals/CommandResultModal', () => ({ default: () => null }));

const { default: ChatInterface } = await import('@/modules/chat/ChatInterface');

const project: Project = { projectId: 'p1', displayName: 'repo', fullPath: '/work/repo', path: '/work/repo' };
const session: ProjectSession = { id: 'session-a', provider: 'claude' };

test('a scheduled message carries the chosen busy mode', async () => {
  render(<ChatInterface isActive selectedProject={project} selectedSession={session} ws={null} sendMessage={() => {}} />);

  await act(async () => { await harness.onSchedule!(new Date('2030-01-01'), 'wait'); });

  assert.equal(harness.schedule.mock.calls.length, 1);
  assert.equal(harness.schedule.mock.calls[0]?.[0].options.onBusy, 'wait');
});
