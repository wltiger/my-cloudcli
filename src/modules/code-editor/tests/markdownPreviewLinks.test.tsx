import assert from 'node:assert/strict';

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, test, vi } from 'vitest';

import MarkdownPreview from '@/modules/code-editor/markdown/MarkdownPreview';

/**
 * A document's own links and images are relative to the folder it is in. The
 * browser would read them relative to this app's address: a link opened the app
 * once more, and an image was never found.
 */

const readFileBlob = vi.fn();
vi.mock('@/shared/api', () => ({
  api: { readFileBlob: (...args: unknown[]) => readFileBlob(...args) },
}));

vi.mock('@/shared/context/ThemeContext', () => ({ useTheme: () => ({ isDarkMode: false }) }));

URL.createObjectURL = vi.fn(() => 'blob:mock-image');
URL.revokeObjectURL = vi.fn();

const onOpenFile = vi.fn();
const scrolledTo: Element[] = [];

beforeEach(() => {
  onOpenFile.mockReset();
  readFileBlob.mockReset();
  readFileBlob.mockResolvedValue({ ok: true, blob: async () => new Blob(['png']) });
  scrolledTo.length = 0;
  Element.prototype.scrollIntoView = function scrollIntoView() {
    scrolledTo.push(this);
  };
});

const DOCUMENT = { projectId: 'p1', path: 'D:\\code\\app\\docs\\guide.md', onOpenFile };
const renderPreview = (content: string, sourceFile = DOCUMENT) => render(
  <div className="prose"><MarkdownPreview content={content} sourceFile={sourceFile} /></div>,
);

test.each([
  ['[a](setup.md)', 'D:\\code\\app\\docs\\setup.md', null],
  ['[a](./img/../setup.md)', 'D:\\code\\app\\docs\\./img/../setup.md', null],
  ['[a](../README.md)', 'D:\\code\\app\\docs\\../README.md', null],
  ['[a](../src/a.ts#L36)', 'D:\\code\\app\\docs\\../src/a.ts', 36],
  ['[a](%E8%AF%B4%E6%98%8E%20%E4%B9%A6.md)', 'D:\\code\\app\\docs\\说明 书.md', null],
  ['[a](setup.md#install)', 'D:\\code\\app\\docs\\setup.md', null],
  ['[a](D:/other/a.md)', 'D:/other/a.md', null],
  ['[a](file:///d:/other/a.md)', 'd:/other/a.md', null],
  ['[a](/src/a.ts)', '/src/a.ts', null],
  ['[a](~/.claude/CLAUDE.md)', '~/.claude/CLAUDE.md', null],
])('%s opens from the folder of the document', (content, path, line) => {
  renderPreview(content);
  const link = screen.getByRole('link');
  assert.equal(link.getAttribute('target'), null);
  assert.equal(fireEvent.click(link), false);
  assert.deepEqual(onOpenFile.mock.calls, [[path, line]]);
});

test('a document with forward slashes keeps them', () => {
  renderPreview('[a](../README.md)', { ...DOCUMENT, path: '/home/me/app/docs/guide.md' });
  fireEvent.click(screen.getByRole('link'));
  assert.deepEqual(onOpenFile.mock.calls, [['/home/me/app/docs/../README.md', null]]);
});

test('a web page still opens in a new tab', () => {
  renderPreview('[a](https://example.com/a.md)');
  const link = screen.getByRole('link');
  assert.equal(link.getAttribute('target'), '_blank');
  assert.equal(fireEvent.click(link), true);
  assert.equal(onOpenFile.mock.calls.length, 0);
});

test('a link to a heading scrolls to it, by the names GitHub gives headings', () => {
  renderPreview([
    '[一](#安装-步骤) [二](#%E5%AE%89%E8%A3%85-%E6%AD%A5%E9%AA%A4-1) [三](#whats-new-in-v2) [四](#nowhere)',
    '## 安装 步骤', '## 安装 步骤', "### What's `new` in v2?",
  ].join('\n\n'));
  for (const name of ['一', '二', '三', '四']) {
    assert.equal(fireEvent.click(screen.getByRole('link', { name })), false, name);
  }
  const headings = screen.getAllByRole('heading');
  assert.equal(headings.length, 3);
  // By position: the first two read the same.
  assert.deepEqual(scrolledTo.map((element) => headings.indexOf(element as HTMLElement)), [0, 1, 2]);
});

test('an image is read from the folder of the document', async () => {
  const { container } = renderPreview('![图](../img/a%2520b.png)');
  await waitFor(() => assert.equal(container.querySelector('img')?.getAttribute('src'), 'blob:mock-image'));
  assert.deepEqual(readFileBlob.mock.calls.map((call) => call.slice(0, 2)), [
    ['p1', 'D:\\code\\app\\docs\\../img/a%20b.png'],
  ]);
});

test('an image by its full path, and one on the web', async () => {
  const { container } = renderPreview('![图](D:/shots/a.png) ![网](https://example.com/b.png)');
  await waitFor(() => assert.equal(container.querySelectorAll('img').length, 2));
  assert.deepEqual(readFileBlob.mock.calls.map((call) => call[1]), ['D:/shots/a.png']);
  assert.ok(container.querySelector('img[src="https://example.com/b.png"]'));
});

test('an image that cannot be read shows its description', async () => {
  readFileBlob.mockResolvedValue({ ok: false });
  const { container } = renderPreview('![流程图](gone.png)');
  assert.ok(await screen.findByText('流程图'));
  assert.equal(container.querySelector('img'), null);
});

test('a text without a place on disk shows its local links and images as text', () => {
  const { container } = render(
    <MarkdownPreview content={'见 [设计](../design.md) ![流程图](a.png) ![](b.png) [网](https://example.com)'} />,
  );
  assert.equal(container.textContent?.trim(), '见 设计 流程图 b.png 网');
  assert.equal(container.querySelectorAll('a').length, 1);
  assert.equal(readFileBlob.mock.calls.length, 0);
});
