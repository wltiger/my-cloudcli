import assert from 'node:assert/strict';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';

import type { Project } from '@/shared/types';

/**
 * Regression guard for the wiring, not the maths: a directory reference clicked
 * in the chat reaches the tree as the model wrote it — relative to the project
 * root — while every node here is keyed by its absolute path. Rendering the
 * real tree is what proves the two ends still meet.
 */

const ROOT = '/home/odoo/workspace/personal';

// One folder's own entries per request, as the server lists them.
const directories: Record<string, unknown[]> = {
  '': [{ type: 'directory', name: 'decisions', path: `${ROOT}/decisions` }],
  [`${ROOT}/decisions`]: [
    { type: 'directory', name: 'old', path: `${ROOT}/decisions/old` },
    { type: 'file', name: '0001-first.md', path: `${ROOT}/decisions/0001-first.md` },
  ],
  [`${ROOT}/decisions/old`]: [{ type: 'file', name: '0000-draft.md', path: `${ROOT}/decisions/old/0000-draft.md` }],
};

vi.mock('@/shared/api', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  api: {
    listDirectory: async (_projectId: string, path: string) => ({
      ok: true,
      json: async () => ({ entries: directories[path] }),
    }),
  },
}));

afterEach(cleanup);

const { default: FileTree } = await import('@/modules/file-tree/FileTree');

const project: Project = { projectId: 'p1', displayName: 'personal', fullPath: ROOT, path: ROOT };

test('a relative directory reference expands that folder in the tree', async () => {
  render(<FileTree selectedProject={project} revealDirectory={{ path: 'decisions/' }} />);

  await waitFor(() => assert.ok(screen.getByText('decisions')));
  // Visible only because the folder was expanded for us.
  await waitFor(() => assert.ok(screen.getByText('0001-first.md')));
});

test('a nested reference opens every folder on the way, each read in turn', async () => {
  render(<FileTree selectedProject={project} revealDirectory={{ path: 'decisions/old/' }} />);

  await waitFor(() => assert.ok(screen.getByText('0000-draft.md')));
});

test('a folder made after its parent was read is found and opened', async () => {
  const view = render(<FileTree selectedProject={project} revealDirectory={null} />);
  fireEvent.click(await screen.findByText('decisions'));
  await waitFor(() => assert.ok(screen.getByText('0001-first.md')));

  const before = directories[`${ROOT}/decisions`];
  directories[`${ROOT}/decisions`] = [{ type: 'directory', name: 'fresh', path: `${ROOT}/decisions/fresh` }, ...before];
  directories[`${ROOT}/decisions/fresh`] = [{ type: 'file', name: 'new.md', path: `${ROOT}/decisions/fresh/new.md` }];
  view.rerender(<FileTree selectedProject={project} revealDirectory={{ path: 'decisions/fresh/' }} />);
  await waitFor(() => assert.ok(screen.getByText('new.md')));

  // Served: closing it again is the user's word.
  fireEvent.click(screen.getByText('fresh'));
  await waitFor(() => assert.ok(!screen.queryByText('new.md')));
  directories[`${ROOT}/decisions`] = before;
});

test('a folder nobody asked for stays closed', async () => {
  render(<FileTree selectedProject={project} revealDirectory={null} />);

  await waitFor(() => assert.ok(screen.getByText('decisions')));
  assert.equal(screen.queryByText('0001-first.md'), null);
});
