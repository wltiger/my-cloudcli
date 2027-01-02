import assert from 'node:assert/strict';

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, test, vi } from 'vitest';

import type { Project } from '@/shared/types';

/** "Show in file manager" in the Files tab: there on this machine only, and what went wrong is said. */

const mocks = vi.hoisted(() => ({
  fileManagerStatus: vi.fn(),
  revealInFileManager: vi.fn(),
}));

vi.mock('@/shared/api', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  api: {
    ...mocks,
    listDirectory: async () => ({
      ok: true,
      json: async () => ({ entries: [{ type: 'file', name: 'a.md', path: 'D:\\app\\a.md' }] }),
    }),
  },
}));

const project: Project = { projectId: 'p1', displayName: 'app', fullPath: 'D:\\app', path: 'D:\\app' };
const REVEAL = /Show in file manager|fileTree.context.reveal/;

const answer = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

const openMenu = async () => {
  vi.resetModules();
  const { default: FileTree } = await import('@/modules/file-tree/FileTree');
  render(<FileTree selectedProject={project} />);
  const row = await screen.findByText('a.md');
  await waitFor(() => assert.equal(mocks.fileManagerStatus.mock.calls.length, 1));
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  fireEvent.contextMenu(row);
};

beforeEach(() => {
  mocks.fileManagerStatus.mockReset();
  mocks.revealInFileManager.mockReset();
});

test('the item shows the file, and an error of the server', async () => {
  mocks.fileManagerStatus.mockResolvedValue(answer({ available: true }));
  mocks.revealInFileManager.mockResolvedValue(answer({ error: 'no desktop here' }, false));
  await openMenu();
  fireEvent.click(await screen.findByRole('menuitem', { name: REVEAL }));
  assert.deepEqual(mocks.revealInFileManager.mock.calls, [['p1', 'D:\\app\\a.md']]);
  assert.ok(await screen.findByText('no desktop here'));
});

test('a browser on another machine does not get the item', async () => {
  mocks.fileManagerStatus.mockResolvedValue(answer({ available: false }));
  await openMenu();
  assert.ok(screen.getAllByRole('menuitem').length > 0);
  assert.ok(!screen.queryByRole('menuitem', { name: REVEAL }));
});
