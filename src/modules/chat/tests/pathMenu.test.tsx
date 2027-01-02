import assert from 'node:assert/strict';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { PathMenuProvider } from '@/modules/chat/transcript/PathMenu';
import { Markdown } from '@/modules/chat/transcript/Markdown';
import type { Project } from '@/shared/types';

/**
 * The menu on a path in a message: a right click with the mouse, a long press
 * with a finger. What it copies is the path the server found, never the text
 * the agent wrote.
 */

const mocks = vi.hoisted(() => ({
  openFileInEditor: vi.fn(),
  openDirectory: vi.fn(),
  findFileReference: vi.fn(),
  fileManagerStatus: vi.fn(),
  revealInFileManager: vi.fn(),
  copyTextToClipboard: vi.fn(),
}));

vi.mock('@/modules/command-palette', () => ({
  usePaletteOps: () => ({ openFileInEditor: mocks.openFileInEditor, openDirectory: mocks.openDirectory }),
}));
vi.mock('@/shared/api', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  findFileReference: mocks.findFileReference,
  api: {
    fileManagerStatus: mocks.fileManagerStatus,
    revealInFileManager: mocks.revealInFileManager,
  },
}));
vi.mock('@/shared/utils', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  copyTextToClipboard: mocks.copyTextToClipboard,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

const OPEN = 'pathMenu.open';
const COPY_ABSOLUTE = 'pathMenu.copyAbsolute';
const COPY_RELATIVE = 'pathMenu.copyRelative';
const REVEAL = 'pathMenu.reveal';

const project: Project = { projectId: 'p1', displayName: 'app', fullPath: 'd:\\code\\app' };

const answer = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });
const found = (path: string, type = 'file') => ({ path, type });

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.findFileReference.mockResolvedValue(found('D:\\code\\app\\src\\foo.ts'));
  mocks.fileManagerStatus.mockResolvedValue(answer({ available: true }));
  mocks.revealInFileManager.mockResolvedValue(answer({ success: true, opened: true }));
  mocks.copyTextToClipboard.mockResolvedValue(true);
});

afterEach(() => {
  vi.useRealTimers();
  window.getSelection()?.removeAllRanges();
});

const message = (markdown: string, current = project) => (
  <PathMenuProvider project={current}>
    <Markdown>{markdown}</Markdown>
  </PathMenuProvider>
);
const renderMessage = (markdown = '改了 `src/foo.ts:12`') => render(message(markdown));
const isDisabled = (name: string) => (screen.getByRole('menuitem', { name }) as HTMLButtonElement).disabled;
const rightClick = (text: string) => fireEvent.contextMenu(screen.getByText(text), { clientX: 20, clientY: 20 });

test('the menu shows the path that was found and copies it', async () => {
  renderMessage();
  const isNativeMenuKept = rightClick('src/foo.ts:12');
  assert.equal(isNativeMenuKept, false);
  await screen.findByText('D:\\code\\app\\src\\foo.ts');
  assert.deepEqual(mocks.findFileReference.mock.calls, [['p1', 'src/foo.ts']]);

  fireEvent.click(screen.getByRole('menuitem', { name: COPY_ABSOLUTE }));
  await waitFor(() => assert.ok(!screen.queryByRole('menu')));
  assert.deepEqual(mocks.copyTextToClipboard.mock.calls, [['D:\\code\\app\\src\\foo.ts']]);
});

test('opening from the menu opens the file it shows, at the line that was asked for', async () => {
  renderMessage();
  rightClick('src/foo.ts:12');
  await screen.findByText('D:\\code\\app\\src\\foo.ts');
  fireEvent.click(screen.getByRole('menuitem', { name: OPEN }));
  assert.deepEqual(mocks.openFileInEditor.mock.calls, [['D:\\code\\app\\src\\foo.ts', 12]]);
});

test('the relative path is written with the slashes of that path', async () => {
  renderMessage();
  rightClick('src/foo.ts:12');
  await screen.findByText('D:\\code\\app\\src\\foo.ts');
  fireEvent.click(screen.getByRole('menuitem', { name: COPY_RELATIVE }));
  await waitFor(() => assert.deepEqual(mocks.copyTextToClipboard.mock.calls, [['src\\foo.ts']]));
});

test('a file outside the project has no relative path to copy', async () => {
  mocks.findFileReference.mockResolvedValue(found('C:\\Users\\me\\.claude\\CLAUDE.md'));
  renderMessage('[说明](~/.claude/CLAUDE.md)');
  rightClick('说明');
  await screen.findByText('C:\\Users\\me\\.claude\\CLAUDE.md');
  assert.equal(isDisabled(COPY_RELATIVE), true);
  assert.equal(isDisabled(COPY_ABSOLUTE), false);
});

test('while the server looks, and when it finds nothing, only opening is offered', async () => {
  let respond: (response: unknown) => void = () => undefined;
  mocks.findFileReference.mockImplementation(() => new Promise((resolve) => { respond = resolve; }));
  renderMessage();
  rightClick('src/foo.ts:12');
  assert.ok(screen.getByText('pathMenu.looking'));
  await screen.findByRole('menuitem', { name: REVEAL });
  for (const name of [COPY_ABSOLUTE, COPY_RELATIVE, REVEAL]) {
    assert.equal(isDisabled(name), true, name);
  }

  await act(async () => respond({ path: null, type: null }));
  assert.ok(screen.getByText('pathMenu.notFound'));
  for (const name of [COPY_ABSOLUTE, COPY_RELATIVE, REVEAL]) {
    assert.equal(isDisabled(name), true, name);
  }
  fireEvent.click(screen.getByRole('menuitem', { name: OPEN }));
  assert.deepEqual(mocks.openFileInEditor.mock.calls, [['src/foo.ts', 12]]);
  assert.ok(!screen.queryByRole('menu'));
});

test('a late answer for a closed menu does not reach the next one', async () => {
  const responses: Array<(response: unknown) => void> = [];
  mocks.findFileReference.mockImplementation(() => new Promise((resolve) => { responses.push(resolve); }));
  renderMessage('`src/a.ts` `src/b.ts`');
  rightClick('src/a.ts');
  fireEvent.keyDown(document.body, { key: 'Escape' });
  assert.ok(!screen.queryByRole('menu'));
  rightClick('src/b.ts');
  await act(async () => responses[1](found('D:\\code\\app\\src\\b.ts')));
  await act(async () => responses[0](found('D:\\code\\app\\src\\a.ts')));
  assert.ok(screen.getByText('D:\\code\\app\\src\\b.ts'));
  assert.ok(!screen.queryByText('D:\\code\\app\\src\\a.ts'));
});

test('an action that finishes late closes its own menu, not the next one', async () => {
  let finish: (response: unknown) => void = () => undefined;
  mocks.revealInFileManager.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  renderMessage('`src/a.ts` `src/b.ts`');
  rightClick('src/a.ts');
  await screen.findByText('D:\\code\\app\\src\\foo.ts');
  fireEvent.click(await screen.findByRole('menuitem', { name: REVEAL }));
  fireEvent.keyDown(document.body, { key: 'Escape' });
  rightClick('src/b.ts');
  await act(async () => finish(answer({ success: true, opened: true })));
  assert.ok(screen.getByRole('menu'));
});

test('a menu goes with the project it was opened in', async () => {
  const markdown = '`src/foo.ts`';
  const view = render(message(markdown));
  rightClick('src/foo.ts');
  await screen.findByText('D:\\code\\app\\src\\foo.ts');
  view.rerender(message(markdown, { ...project, projectId: 'p2' }));
  assert.ok(!screen.queryByRole('menu'));
  view.rerender(message(markdown));
  assert.ok(!screen.queryByRole('menu'), 'and does not come back with it');
});

test('a browser on another machine does not get "show in file manager"', async () => {
  // A fresh copy of everything: the real hook keeps the answer it once got.
  vi.resetModules();
  mocks.fileManagerStatus.mockResolvedValue(answer({ available: false }));
  const fresh = {
    ...await import('@/modules/chat/transcript/PathMenu'),
    ...await import('@/modules/chat/transcript/Markdown'),
  };
  render(
    <fresh.PathMenuProvider project={project}><fresh.Markdown>{'`src/foo.ts`'}</fresh.Markdown></fresh.PathMenuProvider>,
  );
  rightClick('src/foo.ts');
  await screen.findByText('D:\\code\\app\\src\\foo.ts');
  await waitFor(() => assert.equal(mocks.fileManagerStatus.mock.calls.length, 1));
  await act(async () => { await Promise.resolve(); });
  assert.equal(screen.getAllByRole('menuitem').length, 3);
  assert.ok(!screen.queryByRole('menuitem', { name: REVEAL }));
}, 20_000);

test('showing it in the file manager passes on the path that was found', async () => {
  renderMessage();
  rightClick('src/foo.ts:12');
  await screen.findByText('D:\\code\\app\\src\\foo.ts');
  fireEvent.click(await screen.findByRole('menuitem', { name: REVEAL }));
  await waitFor(() => assert.ok(!screen.queryByRole('menu')));
  assert.deepEqual(mocks.revealInFileManager.mock.calls, [['p1', 'D:\\code\\app\\src\\foo.ts']]);
});

test('what the server says about a failed start stays on screen', async () => {
  mocks.revealInFileManager.mockResolvedValue(answer({ error: 'The file manager did not start' }, false));
  renderMessage();
  rightClick('src/foo.ts:12');
  await screen.findByText('D:\\code\\app\\src\\foo.ts');
  fireEvent.click(await screen.findByRole('menuitem', { name: REVEAL }));
  assert.ok(await screen.findByText('The file manager did not start'));
});

test('a right click with text selected leaves the menu to others', async () => {
  renderMessage();
  const code = screen.getByText('src/foo.ts:12');
  window.getSelection()?.selectAllChildren(code);
  fireEvent.mouseDown(code, { button: 2 });
  assert.equal(rightClick('src/foo.ts:12'), true, 'the browser shows its own menu');
  assert.ok(!screen.queryByRole('menu'));
});

test('a word the right click itself selected does not count as selected', async () => {
  renderMessage();
  const code = screen.getByText('src/foo.ts:12');
  // macOS selects the word under the pointer between the press and the menu.
  fireEvent.mouseDown(code, { button: 2 });
  window.getSelection()?.selectAllChildren(code);
  rightClick('src/foo.ts:12');
  assert.ok(screen.getByRole('menu'));
  await screen.findByText('D:\\code\\app\\src\\foo.ts');
});

test('a long press opens the menu, and letting go does not open the file', async () => {
  vi.useFakeTimers();
  renderMessage('[代码](D:/code/app/src/foo.ts)');
  const link = screen.getByText('代码');
  fireEvent.touchStart(link, { touches: [{ clientX: 30, clientY: 30 }] });
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  assert.ok(screen.getByRole('menu'));
  const isClickKept = fireEvent.touchEnd(link, { touches: [] });
  assert.equal(isClickKept, false, 'no click follows the press');
  assert.ok(screen.getByRole('menu'));

  // The next tap is an ordinary one again.
  fireEvent.touchStart(link, { touches: [{ clientX: 30, clientY: 30 }] });
  fireEvent.touchEnd(link, { touches: [] });
  fireEvent.click(link);
  assert.equal(mocks.openFileInEditor.mock.calls.length, 1);
});

test('a finger that moves is scrolling, and a system menu on a long press opens this one', async () => {
  vi.useFakeTimers();
  renderMessage();
  const code = screen.getByText('src/foo.ts:12');
  fireEvent.touchStart(code, { touches: [{ clientX: 30, clientY: 30 }] });
  fireEvent.touchMove(code, { touches: [{ clientX: 30, clientY: 60 }] });
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  assert.ok(!screen.queryByRole('menu'));
  fireEvent.touchEnd(code, { touches: [] });

  // Android asks for its menu on its own, sometimes before the timer here.
  fireEvent.touchStart(code, { touches: [{ clientX: 30, clientY: 30 }] });
  assert.equal(fireEvent.contextMenu(code), false);
  assert.ok(screen.getByRole('menu'));
  fireEvent.touchEnd(code, { touches: [] });
  assert.equal(mocks.openFileInEditor.mock.calls.length, 0);
});

test('without a provider a path keeps the menu of the browser', () => {
  render(<Markdown>{'`src/foo.ts`'}</Markdown>);
  assert.equal(rightClick('src/foo.ts'), true);
});
