import assert from 'node:assert/strict';

import { renderHook, waitFor } from '@testing-library/react';
import { test, vi } from 'vitest';

import type { Project } from '@/shared/types';

/**
 * What a file reference in a chat message opens. The server alone decides which
 * file or folder is meant (an absolute path only ever means itself, see
 * `file-tree-browse.test.ts`); here the answer goes to the editor or to the
 * file tree, and a reference the server cannot place goes to the editor as it
 * was written, which then says what is wrong with it.
 */

const resolveFileReference = vi.fn();

vi.mock('@/shared/api', () => ({
  api: { resolveFileReference: (...args: unknown[]) => resolveFileReference(...args) },
}));

const { useFileOpenResolver } = await import('@/modules/project-workspace/hooks/useFileOpenResolver');

const ROOT = '/home/odoo/workspace/personal';
const project: Project = { projectId: 'p1', displayName: 'personal', fullPath: ROOT };

// What the server finds for a reference; matching itself is tested there.
const found: Record<string, string> = {
  'foo.ts': `${ROOT}/src/foo.ts`,
  'src/foo.ts': `${ROOT}/src/foo.ts`,
  'D:/Notes/a.md': 'D:\\Notes\\a.md',
};
const foundDirectories: Record<string, string> = {
  'docs/agents/': `${ROOT}/docs/agents`,
  '~/.claude/': '/home/odoo/.claude',
};

const setup = () => {
  resolveFileReference.mockReset();
  resolveFileReference.mockImplementation(async (_projectId: string, reference: string) => ({
    ok: true,
    json: async () => {
      const directory = foundDirectories[reference];
      const file = found[reference];
      return directory ? { path: directory, type: 'directory' } : { path: file ?? null, type: file ? 'file' : null };
    },
  }));
  const onFileOpen = vi.fn();
  const onDirectoryOpen = vi.fn();
  const { result } = renderHook(() => useFileOpenResolver(project, onFileOpen, onDirectoryOpen));
  return { resolve: result.current, onFileOpen, onDirectoryOpen };
};

test('an absolute path the server cannot find reaches the editor as it was written', async () => {
  const { resolve, onFileOpen } = setup();
  resolve('/home/odoo/.claude/CLAUDE.md');
  await waitFor(() => assert.equal(onFileOpen.mock.calls.length, 1));
  assert.equal(onFileOpen.mock.calls[0][0], '/home/odoo/.claude/CLAUDE.md');
  assert.deepEqual(resolveFileReference.mock.calls, [['p1', '/home/odoo/.claude/CLAUDE.md']]);
});

test('the path opens the way the server writes it', async () => {
  const { resolve, onFileOpen } = setup();
  resolve('D:/Notes/a.md');
  await waitFor(() => assert.equal(onFileOpen.mock.calls.length, 1));
  assert.equal(onFileOpen.mock.calls[0][0], 'D:\\Notes\\a.md');
});

test('a folder of the project goes to the tree, one outside it to the editor', async () => {
  const { resolve, onFileOpen, onDirectoryOpen } = setup();
  resolve('docs/agents/');
  await waitFor(() => assert.deepEqual(onDirectoryOpen.mock.calls, [['docs/agents']]));
  assert.equal(onFileOpen.mock.calls.length, 0);

  resolve('~/.claude/');
  await waitFor(() => assert.equal(onFileOpen.mock.calls.length, 1));
  assert.equal(onFileOpen.mock.calls[0][0], '/home/odoo/.claude');
  assert.equal(onDirectoryOpen.mock.calls.length, 1);
});

test('the last reference clicked wins when an earlier one is answered late', async () => {
  const { resolve, onFileOpen } = setup();
  let answerFirst: (response: unknown) => void = () => undefined;
  resolveFileReference.mockImplementationOnce(() => new Promise((done) => { answerFirst = done; }));
  resolve('slow.ts');
  resolve('foo.ts');
  await waitFor(() => assert.equal(onFileOpen.mock.calls.length, 1));
  answerFirst({ ok: true, json: async () => ({ path: `${ROOT}/slow.ts`, type: 'file' }) });
  await new Promise((done) => { setTimeout(done, 0); });
  assert.deepEqual(onFileOpen.mock.calls.map((call) => call[0]), [`${ROOT}/src/foo.ts`]);
});

test('an absolute path inside the project resolves to itself, as before', async () => {
  const { resolve, onFileOpen } = setup();
  resolve(`${ROOT}/src/foo.ts`);
  await waitFor(() => assert.equal(onFileOpen.mock.calls.length, 1));
  assert.equal(onFileOpen.mock.calls[0][0], `${ROOT}/src/foo.ts`);
});

test('partial references open the file the server finds', async () => {
  const { resolve, onFileOpen } = setup();
  resolve('foo.ts');
  await waitFor(() => assert.equal(onFileOpen.mock.calls.length, 1));
  assert.equal(onFileOpen.mock.calls[0][0], `${ROOT}/src/foo.ts`);

  const second = setup();
  second.resolve('src/foo.ts');
  await waitFor(() => assert.equal(second.onFileOpen.mock.calls.length, 1));
  assert.equal(second.onFileOpen.mock.calls[0][0], `${ROOT}/src/foo.ts`);
});

test('diffInfo and line survive', async () => {
  const { resolve, onFileOpen } = setup();
  const diffInfo = { old_string: 'a', new_string: 'b' };
  resolve('/home/odoo/.claude/CLAUDE.md', diffInfo, 150);
  await waitFor(() => assert.equal(onFileOpen.mock.calls.length, 1));
  assert.deepEqual(onFileOpen.mock.calls[0].slice(1), [diffInfo, 150]);
});

test('surrounding whitespace never reaches the API as part of the path', async () => {
  const { resolve, onFileOpen } = setup();
  resolve('  /home/odoo/.claude/CLAUDE.md ');
  await waitFor(() => assert.equal(onFileOpen.mock.calls.length, 1));
  assert.equal(onFileOpen.mock.calls[0][0], '/home/odoo/.claude/CLAUDE.md');

  const second = setup();
  second.resolve('nope.ts ');
  await waitFor(() => assert.equal(second.onFileOpen.mock.calls.length, 1));
  assert.equal(second.onFileOpen.mock.calls[0][0], 'nope.ts');
});
