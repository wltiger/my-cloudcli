import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, test, vi } from 'vitest';

import { AskQuestionText } from '@/modules/chat/tools/InteractiveRenderers/AskQuestionText';
import { Markdown } from '@/modules/chat/transcript/Markdown';

/**
 * A file named in a message opens in the editor, whichever way the agent wrote
 * it: Codex links `D:/…`, agy `file:///…#L36-L44`, and all of them put paths in
 * inline code. react-markdown empties the first two as unsafe links, and a link
 * with an empty address opens the app once more.
 */

const { openFileInEditor, openDirectory } = vi.hoisted(() => ({
  openFileInEditor: vi.fn(),
  openDirectory: vi.fn(),
}));

vi.mock('@/modules/command-palette', () => ({
  usePaletteOps: () => ({ openFileInEditor, openDirectory }),
}));

beforeEach(() => {
  openFileInEditor.mockClear();
  openDirectory.mockClear();
});

// The form these links take in real sessions: a link text that is no path itself.
test.each([
  ['[指南](D:/code/app/docs/guide.md)', 'D:/code/app/docs/guide.md', null],
  ['[报告](<D:/我 的/报告.md>)', 'D:/我 的/报告.md', null],
  ['[报告](D:\\docs\\report.md)', 'D:\\docs\\report.md', null],
  ['[说明](file:///d:/code/app/a.ts#L36-L44)', 'd:/code/app/a.ts', 36],
  ['[说明](file:///home/me/a.ts)', '/home/me/a.ts', null],
  ['[这里](foo.ts:12)', 'foo.ts', 12],
  ['[spec.md](D:/code/other/spec.md)', 'D:/code/other/spec.md', null],
  ['[许可证](LICENSE)', 'LICENSE', null],
])('%s opens in the editor', (markdown, path, line) => {
  render(<Markdown>{markdown}</Markdown>);
  const link = screen.getByRole('link');
  assert.notEqual(link.getAttribute('target'), '_blank');
  const isDefaultKept = fireEvent.click(link);
  assert.equal(isDefaultKept, false, 'the browser does not follow it');
  assert.deepEqual(openFileInEditor.mock.calls, [[path, line]]);
});

test('a link with no address and no path in its text is plain text', () => {
  const { container } = render(
    <Markdown>{'[备注]() 和 [危险](javascript:alert(1)) 和 [javascript:alert(1)//]()'}</Markdown>,
  );
  assert.equal(container.querySelector('a'), null);
  assert.match(container.textContent ?? '', /备注 和 危险 和 javascript:alert\(1\)/);
});

test('a path in inline code opens by click and by Enter', () => {
  render(<Markdown>{'改了 `src/foo.ts:12`。'}</Markdown>);
  const code = screen.getByText('src/foo.ts:12');
  assert.equal(code.tagName, 'CODE');
  fireEvent.click(code);
  fireEvent.keyDown(code, { key: 'Enter' });
  assert.deepEqual(openFileInEditor.mock.calls, [['src/foo.ts', 12], ['src/foo.ts', 12]]);
});

test('a folder in inline code goes to the file tree', () => {
  render(<Markdown>{'看 `docs/agents/`'}</Markdown>);
  fireEvent.click(screen.getByText('docs/agents/'));
  assert.deepEqual(openDirectory.mock.calls, [['docs/agents/']]);
  assert.equal(openFileInEditor.mock.calls.length, 0);
});

test('inline code that is no path, and block code, are left alone', () => {
  render(<Markdown>{'运行 `npm test`，见 `feat/foo`\n\n```\nsrc/block.ts\n```'}</Markdown>);
  for (const text of ['npm test', 'feat/foo']) {
    const code = screen.getByText(text);
    assert.equal(code.getAttribute('role'), null);
    fireEvent.click(code);
  }
  fireEvent.click(screen.getByText('src/block.ts'));
  assert.equal(openFileInEditor.mock.calls.length, 0);
});

test('inline code inside a link opens once, and never beside a web page', () => {
  render(<Markdown>{'[`src/foo.ts`](D:/app/src/foo.ts) [`src/bar.ts`](https://example.com/bar)'}</Markdown>);
  fireEvent.click(screen.getByText('src/foo.ts'));
  fireEvent.click(screen.getByText('src/bar.ts'));
  assert.deepEqual(openFileInEditor.mock.calls, [['D:/app/src/foo.ts', null]]);
});

test('selecting part of an inline path does not open it', () => {
  render(<Markdown>{'改了 `src/foo.ts`'}</Markdown>);
  const code = screen.getByText('src/foo.ts');
  window.getSelection()?.selectAllChildren(code);
  fireEvent.click(code);
  window.getSelection()?.removeAllRanges();
  assert.equal(openFileInEditor.mock.calls.length, 0);
});

test('a path in a quoted block opens the file, not the source of the quote', () => {
  const onQuoteClick = vi.fn();
  render(<Markdown onQuoteClick={onQuoteClick}>{'> 见 `src/foo.ts`'}</Markdown>);
  fireEvent.click(screen.getByText('src/foo.ts'));
  assert.deepEqual(openFileInEditor.mock.calls, [['src/foo.ts', null]]);
  assert.equal(onQuoteClick.mock.calls.length, 0);
});

test('a path in an option of a question is not a control of its own', () => {
  const onPick = vi.fn();
  const { container } = render(
    <button type="button" onClick={onPick}><AskQuestionText text="保留 `server/`，见 [目录](server/)" /></button>,
  );
  assert.equal(container.querySelector('a'), null);
  const code = screen.getByText('server/');
  assert.equal(code.getAttribute('role'), null);
  fireEvent.click(code);
  assert.equal(onPick.mock.calls.length, 1);
  assert.equal(openDirectory.mock.calls.length, 0);
});

test('a file the question itself names opens, and Enter on it does not answer the question', () => {
  const onPanelKey = vi.fn();
  render(
    <div onKeyDown={onPanelKey}><AskQuestionText canOpenFiles text="先看 [方案](plan.md) 和 `src/foo.ts`" /></div>,
  );
  fireEvent.click(screen.getByText('方案'));
  const code = screen.getByText('src/foo.ts');
  fireEvent.keyDown(code, { key: 'Enter' });
  fireEvent.keyDown(screen.getByText('方案'), { key: 'Enter' });
  assert.deepEqual(openFileInEditor.mock.calls, [['plan.md', null], ['src/foo.ts', null]]);
  assert.equal(onPanelKey.mock.calls.length, 0);
});
