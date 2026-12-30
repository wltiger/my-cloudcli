import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import JSZip from 'jszip';
import { test, vi } from 'vitest';

import type { FileTreeNode, Project } from '@/shared/types';

/** The tree holds only opened folders, so a download has to read the rest itself. */

const directories: Record<string, unknown[]> = {
  '/app/src': [
    { type: 'directory', name: 'deep', path: '/app/src/deep' },
    { type: 'file', name: 'index.ts', path: '/app/src/index.ts' },
  ],
  '/app/src/deep': [{ type: 'file', name: 'leaf.ts', path: '/app/src/deep/leaf.ts' }],
};
const listDirectory = vi.fn(async (_projectId: string, path: string, _showHidden: boolean) => ({
  ok: true,
  json: async () => ({ entries: directories[path] }),
}));
const downloadBlob = vi.fn();
const showToast = vi.fn();

vi.mock('@/shared/api', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  api: {
    listDirectory,
    readFileBlob: async (_projectId: string, path: string) => ({
      ok: true,
      // Text, because jsdom's JSZip does not know Node's own ArrayBuffer.
      arrayBuffer: async () => `content of ${path}`,
    }),
  },
}));
vi.mock('@/shared/utils', () => ({ copyTextToClipboard: vi.fn(), downloadBlob }));

const { useFileTreeOperations } = await import('@/modules/file-tree/hooks/useFileTreeOperations');

test('a folder that was never opened downloads with everything in it', async () => {
  const project = { projectId: 'p1', displayName: 'app', fullPath: '/app', path: '/app' } as Project;
  const { result } = renderHook(() => useFileTreeOperations({
    selectedProject: project,
    showHidden: true,
    onRefresh: () => {},
    showToast,
  }));

  const folder: FileTreeNode = { type: 'directory', name: 'src', path: '/app/src' };
  await act(() => result.current.handleDownload(folder));

  assert.deepEqual(showToast.mock.calls.map(([, type]) => type), ['success'], String(showToast.mock.calls[0]?.[0]));
  const [blob, name] = downloadBlob.mock.calls[0];
  assert.equal(name, 'src.zip');
  const zip = await JSZip.loadAsync(blob);
  assert.deepEqual(
    Object.values(zip.files).filter((entry) => !entry.dir).map((entry) => entry.name).sort(),
    ['deep/leaf.ts', 'index.ts'],
  );
  assert.ok(listDirectory.mock.calls.every(([, , showHidden]) => showHidden === true));
});
