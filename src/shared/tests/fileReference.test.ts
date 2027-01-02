import assert from 'node:assert/strict';

import { test } from 'vitest';

import {
  copyableRelativePath,
  keepFileUrl,
  parseFileHref,
  parseFileSrc,
  parseInlinePath,
  toProjectRelative,
} from '@/shared/fileReference';

/** What agents really write as a link, a line suffix included, and what it has to open. */
test.each([
  ['D:/a/b.md', 'D:/a/b.md', null],
  ['D:%5Ca%5Cb.md', 'D:\\a\\b.md', null],
  ['/D:/a.md', 'D:/a.md', null],
  ['/d%3A/a.md', 'd:/a.md', null],
  ['D:/%E6%88%91%20%E7%9A%84/%E6%8A%A5%E5%91%8A.md', 'D:/我 的/报告.md', null],
  ['file:///d:/a.ts#L36-L44', 'd:/a.ts', 36],
  ['file:///d:/a.ts#L36', 'd:/a.ts', 36],
  ['file:///home/me/a.ts', '/home/me/a.ts', null],
  ['file://localhost/home/me/a.ts', '/home/me/a.ts', null],
  ['file:/D:/a.ts', 'D:/a.ts', null],
  ['file://D:/a.ts', 'D:/a.ts', null],
  ['file://host/share/a.ts', '//host/share/a.ts', null],
  ['foo.ts:12', 'foo.ts', 12],
  ['a.md:12:3', 'a.md', 12],
  ['src/foo.ts:12-20', 'src/foo.ts', 12],
  ['a%23L36.md#L44', 'a#L36.md', 44],
  ['notes.md%3A12', 'notes.md:12', null],
  ['notes%23L36', 'notes#L36', null],
  ['100%25%20done.md', '100% done.md', null],
  ['name#part.md', 'name#part.md', null],
  ['docs/guide.md#install-it', 'docs/guide.md', null],
  ['docs/guide.md#%E5%AE%89%E8%A3%85', 'docs/guide.md', null],
])('the link %s opens %s at line %s', (href, path, line) => {
  assert.deepEqual(parseFileHref(href), { path, line });
});

test.each([
  ['D:/x/%E5%9B%BE%201.png', 'D:/x/图 1.png'],
  ['file:///d:/x/y.png', 'd:/x/y.png'],
  ['../shots/a.png', '../shots/a.png'],
  ['./out/a.png', 'out/a.png'],
  ['literal%2520.png', 'literal%20.png'],
  ['shot:12', 'shot:12'],
])('the image %s is read from %s', (src, path) => {
  assert.equal(parseFileSrc(src), path);
});

test('links to files survive the filter that removes unsafe ones', () => {
  for (const url of ['D:/a.md', 'd:%5Ca.md', 'file:///d:/a.md', 'FILE:///a.md', 'foo.ts:12', 'foo.ts:12:3']) {
    assert.equal(keepFileUrl(url), url);
  }
  for (const url of ['https://a.com/b.md', 'docs/a.md', '/a.md:12', '#part']) {
    assert.equal(keepFileUrl(url), url);
  }
  for (const url of ['javascript:alert(1)', 'vbscript:x', 'data:text/html,x', 'javascript:12']) {
    assert.equal(keepFileUrl(url), '', url);
  }
});

test.each([
  ['src/foo.ts:12', 'src/foo.ts', 12],
  ['src/foo.ts#L3', 'src/foo.ts', 3],
  ['src\\foo.ts', 'src\\foo.ts', null],
  ['foo.ts', 'foo.ts', null],
  ['README.md', 'README.md', null],
  ['.env', '.env', null],
  ['.env.local', '.env.local', null],
  ['.gitignore', '.gitignore', null],
  ['Dockerfile', 'Dockerfile', null],
  ['docker/Dockerfile', 'docker/Dockerfile', null],
  ['docs/agents/', 'docs/agents/', null],
  ['src\\dir\\', 'src\\dir\\', null],
  ['~/.claude/CLAUDE.md', '~/.claude/CLAUDE.md', null],
  ['~/.claude', '~/.claude', null],
  ['./scripts/run', './scripts/run', null],
  ['../other/a.ts', '../other/a.ts', null],
  ['logs/server.log', 'logs/server.log', null],
  ['D:\\My Docs\\中文稿.md', 'D:\\My Docs\\中文稿.md', null],
  ['D:/a b/c', 'D:/a b/c', null],
  ['/etc/nginx/nginx.conf', '/etc/nginx/nginx.conf', null],
  // Inline code is literal: nothing in it is decoded.
  ['src/literal%20.ts', 'src/literal%20.ts', null],
])('the inline code %s is a path', (text, path, line) => {
  assert.deepEqual(parseInlinePath(text), { path, line });
});

test.each([
  'upstream/v1.37.14',
  'feat/foo',
  'application/json',
  'console.log',
  'process.env',
  'Node.js',
  'Vue.js',
  'Next.js',
  'src/**/*.test.ts',
  '//',
  '/',
  '*/',
  'cat src/foo.ts',
  'git diff -- src/a.ts',
  'https://a.com/b.html',
  'file:///d:/a.md',
  'a < b.ts',
  'src/<name>.ts',
  'foo',
  '',
  ' ',
  'npm',
  '1.37.14',
  '12:30',
  'foo.bar()',
])('the inline code %j is not a path', (text) => {
  assert.equal(parseInlinePath(text), null);
});

test('a path is made relative to its project whatever the slashes and letter case', () => {
  assert.equal(toProjectRelative('D:\\Code\\App\\src\\a.ts', 'd:\\code\\app'), 'src/a.ts');
  assert.equal(toProjectRelative('/home/me/app/docs/', '/home/me/app'), 'docs');
  assert.equal(toProjectRelative('/home/me/app', '/home/me/app/'), '');
  assert.equal(toProjectRelative('/home/me/apple/a.ts', '/home/me/app'), null);
  assert.equal(toProjectRelative('D:\\a.ts', 'D:\\'), 'a.ts');
  assert.equal(toProjectRelative('/a.ts', '/'), 'a.ts');
  // Two folders, except on Windows.
  assert.equal(toProjectRelative('/home/me/App/src', '/home/me/app'), null);
});

test('a relative path is copied with the slashes of the path it comes from', () => {
  assert.equal(copyableRelativePath('D:\\Code\\App\\src\\a.ts', 'd:\\code\\app'), 'src\\a.ts');
  assert.equal(copyableRelativePath('/home/me/app/src/a.ts', '/home/me/app'), 'src/a.ts');
  assert.equal(copyableRelativePath('D:\\Code\\App', 'd:\\code\\app'), '.');
  assert.equal(copyableRelativePath('D:\\other\\a.ts', 'd:\\code\\app'), null);
});
