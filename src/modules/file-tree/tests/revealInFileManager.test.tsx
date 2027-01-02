import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import { test, vi } from 'vitest';

import FileTree from '@/modules/file-tree/FileTree';
import type { Project } from '@/shared/types';

/**
 * "Show in file manager" in the Files tab: there on this machine only, and what
 * went wrong is said. Whether this is that machine is asked by `useFileManager`,
 * which `pathMenu.test.tsx` runs for real.
 */

const { fileManager } = vi.hoisted(() => ({
  fileManager: { reveal: null as ((path: string) => Promise<void>) | null },
}));

vi.mock('@/shared/hooks/useFileManager', () => ({ useFileManager: () => fileManager.reveal }));
vi.mock('@/shared/api', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  api: {
    listDirectory: async () => ({
      ok: true,
      json: async () => ({ entries: [{ type: 'file', name: 'a.md', path: 'D:\\app\\a.md' }] }),
    }),
  },
}));

const project: Project = { projectId: 'p1', displayName: 'app', fullPath: 'D:\\app', path: 'D:\\app' };
const REVEAL = /Show in file manager|fileTree.context.reveal/;

const openMenu = async () => {
  render(<FileTree selectedProject={project} />);
  fireEvent.contextMenu(await screen.findByText('a.md'));
};

test('the item shows the file, and an error of the server', async () => {
  const reveal = vi.fn(async () => { throw new Error('no desktop here'); });
  fileManager.reveal = reveal;
  await openMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: REVEAL }));
  assert.deepEqual(reveal.mock.calls, [['D:\\app\\a.md']]);
  assert.ok(await screen.findByText('no desktop here'));
});

test('a browser on another machine does not get the item', async () => {
  fileManager.reveal = null;
  await openMenu();
  assert.ok(screen.getAllByRole('menuitem').length > 0);
  assert.ok(!screen.queryByRole('menuitem', { name: REVEAL }));
});
