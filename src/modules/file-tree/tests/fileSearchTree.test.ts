import assert from 'node:assert/strict';

import { test } from 'vitest';

import { buildSearchTree } from '@/modules/file-tree/utils/fileSearchTree';
import type { FileTreeNode } from '@/shared/types';

const match = (type: 'file' | 'directory', relativePath: string, root = '/work/app', separator = '/') => ({
  type,
  name: relativePath.slice(relativePath.lastIndexOf('/') + 1),
  path: [root, ...relativePath.split('/')].join(separator),
  relativePath,
  size: 1,
});

const outline = (nodes: FileTreeNode[]): unknown[] => (
  nodes.map((node) => (node.children ? [node.path, outline(node.children)] : node.path))
);

test('matches share the folders above them, folders before files', () => {
  const tree = buildSearchTree([
    match('file', 'z.ts'),
    match('file', 'src/b.ts'),
    match('file', 'src/a.ts'),
    match('file', 'src/lib/c.ts'),
  ]);

  assert.deepEqual(outline(tree), [
    ['/work/app/src', [['/work/app/src/lib', ['/work/app/src/lib/c.ts']], '/work/app/src/a.ts', '/work/app/src/b.ts']],
    '/work/app/z.ts',
  ]);
});

test('a folder that matches is one node, whether it comes before or after a match inside it', () => {
  for (const matches of [
    [match('directory', 'src'), match('file', 'src/a.ts')],
    [match('file', 'src/a.ts'), match('directory', 'src')],
  ]) {
    const tree = buildSearchTree(matches);
    assert.deepEqual(outline(tree), [['/work/app/src', ['/work/app/src/a.ts']]]);
    assert.equal(tree[0].size, 1);
  }
  assert.equal(buildSearchTree([match('directory', 'src')])[0].children, undefined);
});

test('folders above a match keep the server path form on Windows', () => {
  const tree = buildSearchTree([match('file', 'src/lib/a.ts', 'd:\\work\\app', '\\')]);
  assert.deepEqual(outline(tree), [
    ['d:\\work\\app\\src', [['d:\\work\\app\\src\\lib', ['d:\\work\\app\\src\\lib\\a.ts']]]],
  ]);
});
