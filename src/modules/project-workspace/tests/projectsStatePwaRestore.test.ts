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
const sessionDetails = vi.fn();

vi.mock('@/shared/api', () => ({
  api: {
    projects: () => projectsResponse(),
    projectTaskmaster: () => Promise.resolve({ ok: false }),
    sessionDetails: (sessionId: string) => sessionDetails(sessionId),
    projectSessions: () => Promise.resolve({ ok: false }),
  },
}));

vi.mock('@/shared/hooks/useDeviceSettings', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  getIsPWA: () => true,
}));

const resolvesTo = (sessionId: string) => ({
  ok: true,
  json: async () => ({ data: { sessionId, project: { projectId: 'project-1' } } }),
});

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
  localStorage.clear();
  projectsResponse.mockReset();
  projectsResponse.mockResolvedValue({ ok: true, json: async () => [PROJECT] });
  sessionDetails.mockReset();
  sessionDetails.mockResolvedValue({ ok: false });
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

test('once the reopened session resolved, a later dead link to it is the user\'s own', async () => {
  localStorage.setItem('lastActiveSessionId', 'S1');
  sessionDetails.mockResolvedValueOnce(resolvesTo('S1'));
  const { view, navigate } = await renderProjectsState(undefined);
  await waitFor(() => assert.equal(view.result.current.selectedSession?.id, 'S1'));

  // Later in the same run its project is deleted (which goes home), and the user opens its link again.
  act(() => view.result.current.handleProjectDelete('project-1'));
  const navigationsBefore = navigate.mock.calls.length;
  act(() => view.rerender({ sessionId: 'S1' }));
  await waitFor(() => assert.equal(sessionDetails.mock.calls.length, 2));
  await new Promise((resolve) => setTimeout(resolve, 50));

  assert.deepEqual(navigate.mock.calls.slice(navigationsBefore), [], 'the dead link is not undone as if the relaunch had opened it');
});
