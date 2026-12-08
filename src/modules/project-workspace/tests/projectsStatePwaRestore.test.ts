import assert from 'node:assert/strict';

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import type { Project } from '@/shared/types';

/**
 * Fork entry 7: an installed app relaunched at `/` reopens the last session.
 * When that session no longer exists, the redirect must not leave the app on a
 * dead `/session/<id>` URL (which also blocks the single-project auto-select):
 * it goes back to `/`. A stale link the user opened themselves keeps upstream's
 * behavior.
 */

const projectsResponse = vi.fn();
let isPwa = true;

vi.mock('@/shared/api', () => ({
  api: {
    projects: () => projectsResponse(),
    projectTaskmaster: () => Promise.resolve({ ok: false }),
    sessionDetails: () => Promise.resolve({ ok: false }),
    projectSessions: () => Promise.resolve({ ok: false }),
  },
}));

vi.mock('@/shared/hooks/useDeviceSettings', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  getIsPWA: () => isPwa,
}));

const PROJECT: Project = {
  projectId: 'project-1',
  path: '/repo',
  fullPath: '/repo',
  displayName: 'Repo',
  isStarred: false,
  sessions: [],
  sessionMeta: { hasMore: false, total: 0 },
};

const renderProjectsState = async (initialSessionId: string | undefined) => {
  const { useProjectsState } = await import('@/modules/project-workspace/hooks/useProjectsState');
  // The router: navigating changes the session id the hook is given. The
  // relaunch redirect fires during the first render, before `rerender` exists,
  // so that one is applied right after.
  const toSessionId = (to: string) => (to.startsWith('/session/') ? to.slice('/session/'.length) : undefined);
  let rerender: ((props: { sessionId: string | undefined }) => void) | null = null;
  let pending: string | null = null;
  const navigate = vi.fn((to: string) => {
    if (rerender) rerender({ sessionId: toSessionId(to) });
    else pending = to;
  });
  const view = renderHook(
    ({ sessionId }: { sessionId: string | undefined }) => useProjectsState({
      sessionId,
      navigate: navigate as never,
      subscribe: () => () => {},
      isMobile: false,
      isSessionProcessing: () => false,
    }),
    { initialProps: { sessionId: initialSessionId } },
  );
  rerender = view.rerender;
  if (pending !== null) act(() => view.rerender({ sessionId: toSessionId(pending as string) }));
  return { view, navigate };
};

beforeEach(() => {
  isPwa = true;
  localStorage.clear();
  projectsResponse.mockReset();
  projectsResponse.mockResolvedValue({ ok: true, json: async () => [PROJECT] });
});

afterEach(() => {
  vi.resetModules();
});

test('a relaunch that reopens a deleted session goes back to / and selects the only project', async () => {
  localStorage.setItem('lastActiveSessionId', 'gone-1');
  const { view, navigate } = await renderProjectsState(undefined);

  await waitFor(() => assert.deepEqual(navigate.mock.calls.at(-1), ['/', { replace: true }]));
  assert.deepEqual(navigate.mock.calls[0], ['/session/gone-1', { replace: true }]);
  assert.equal(localStorage.getItem('lastActiveSessionId'), null, 'the dead id is forgotten');
  await waitFor(() => assert.equal(view.result.current.selectedProject?.projectId, 'project-1'));
});

test('a stale link the user opened is left as upstream handles it', async () => {
  const { navigate } = await renderProjectsState('gone-2');

  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(navigate.mock.calls.some(([to]) => to === '/'), false);
});
