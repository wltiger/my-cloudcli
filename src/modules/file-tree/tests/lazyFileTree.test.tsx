import assert from 'node:assert/strict';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import type { FileSearchResult, Project } from '@/shared/types';

const ROOT = '/work/app';
const entry = (type: 'file' | 'directory', path: string) => (
  { type, name: path.slice(path.lastIndexOf('/') + 1), path: `${ROOT}/${path}`, relativePath: path }
);
const file = (path: string) => entry('file', path);
const folder = (path: string) => entry('directory', path);

let directories: Record<string, unknown[]>;
let searchResult: FileSearchResult;
const listDirectory = vi.fn();
const searchFiles = vi.fn();
const deleteFile = vi.fn();

/** The observers of the drawn page, so a test can say which part is in view. */
class FakeIntersectionObserver {
  static all: FakeIntersectionObserver[] = [];

  constructor(private readonly callback: (entries: unknown[]) => void) {
    FakeIntersectionObserver.all.push(this);
  }

  observe() {}

  disconnect() {}

  report(isIntersecting: boolean, height: number) {
    this.callback([{ isIntersecting, boundingClientRect: { height } }]);
  }
}

vi.mock('@/shared/api', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  api: { listDirectory, searchFiles, deleteFile },
}));

const { default: FileTree } = await import('@/modules/file-tree/FileTree');

const project = (projectId = 'p1'): Project => ({ projectId, displayName: 'app', fullPath: ROOT, path: ROOT });
const ok = (body: unknown) => ({ ok: true, json: async () => body });
const requestedPaths = () => listDirectory.mock.calls.map(([, path]) => path);

beforeEach(() => {
  localStorage.clear();
  directories = {
    '': [folder('src'), file('README.md')],
    [`${ROOT}/src`]: [folder('src/deep'), file('src/index.ts')],
    [`${ROOT}/src/deep`]: [file('src/deep/leaf.ts')],
  };
  searchResult = { entries: [], hasMore: false, coverage: 'complete' };
  listDirectory.mockReset().mockImplementation(async (_projectId: string, path: string) => (
    directories[path]
      ? ok({ entries: directories[path] })
      : { ok: false, json: async () => ({ error: `Folder not found: ${path}` }) }
  ));
  searchFiles.mockReset().mockImplementation(async () => ok(searchResult));
  deleteFile.mockReset().mockImplementation(async () => ok({}));
  FakeIntersectionObserver.all = [];
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('only the project root is read until a folder is opened', async () => {
  render(<FileTree selectedProject={project()} />);
  await screen.findByText('README.md');
  assert.deepEqual(requestedPaths(), ['']);

  fireEvent.click(screen.getByText('src'));
  await screen.findByText('index.ts');
  assert.deepEqual(requestedPaths(), ['', `${ROOT}/src`]);
  assert.ok(!screen.queryByText('leaf.ts'));
});

test('opening a folder again reads it anew, and shows the old content meanwhile', async () => {
  render(<FileTree selectedProject={project()} />);
  fireEvent.click(await screen.findByText('src'));
  await screen.findByText('index.ts');

  fireEvent.click(screen.getByText('src'));
  directories[`${ROOT}/src`] = [file('src/index.ts'), file('src/added.ts')];
  fireEvent.click(screen.getByText('src'));

  assert.ok(screen.getByText('index.ts'));
  await screen.findByText('added.ts');
});

test('a folder that cannot be read reports why and is not requested in a loop', async () => {
  delete directories[`${ROOT}/src`];
  render(<FileTree selectedProject={project()} />);
  fireEvent.click(await screen.findByText('src'));

  await screen.findByText(`Folder not found: ${ROOT}/src`);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
  assert.deepEqual(requestedPaths(), ['', `${ROOT}/src`]);
  assert.ok(screen.getByText('README.md'));
});

test('a failing project root shows the server message instead of the tree', async () => {
  directories = {};
  render(<FileTree selectedProject={project()} />);
  await screen.findByText('Folder not found:');
});

test('refresh reads the root and the open folders, without an error for one that is gone', async () => {
  render(<FileTree selectedProject={project()} />);
  fireEvent.click(await screen.findByText('src'));
  await screen.findByText('index.ts');
  listDirectory.mockClear();

  delete directories[`${ROOT}/src`];
  directories[''] = [file('README.md')];
  fireEvent.click(screen.getByLabelText('Refresh'));

  await waitFor(() => assert.ok(!screen.queryByText('src')));
  assert.deepEqual(requestedPaths(), ['', `${ROOT}/src`]);
  assert.ok(!screen.queryByText(`Folder not found: ${ROOT}/src`));
});

test('the hidden files switch reads open folders again and is remembered', async () => {
  const view = render(<FileTree selectedProject={project()} />);
  fireEvent.click(await screen.findByText('src'));
  await screen.findByText('index.ts');
  assert.ok(listDirectory.mock.calls.every(([, , showHidden]) => showHidden === false));
  listDirectory.mockClear();

  directories[''] = [folder('.git'), folder('src')];
  fireEvent.click(screen.getByLabelText(/^Show hidden/));
  await screen.findByText('.git');
  assert.deepEqual(listDirectory.mock.calls.map(([, path, showHidden]) => [path, showHidden]), [
    ['', true],
    [`${ROOT}/src`, true],
  ]);

  view.unmount();
  render(<FileTree selectedProject={project()} />);
  await screen.findByText('.git');
  assert.equal(listDirectory.mock.calls.at(-1)?.[2], true);
});

test('another project never reads the folders left open in the last one', async () => {
  const view = render(<FileTree selectedProject={project()} />);
  fireEvent.click(await screen.findByText('src'));
  await screen.findByText('index.ts');
  listDirectory.mockClear();

  directories = { '': [file('other.md')] };
  view.rerender(<FileTree selectedProject={project('p2')} />);
  await screen.findByText('other.md');

  assert.deepEqual(listDirectory.mock.calls.map(([projectId, path]) => [projectId, path]), [['p2', '']]);
});

test('a long folder draws only the rows near the visible area, and keeps the height of the rest', { timeout: 20_000 }, async () => {
  // Hundreds of rows: the plain view keeps this quick on a busy machine.
  localStorage.setItem('file-tree-view-mode', 'simple');
  directories[''] = [folder('dir'), ...Array.from({ length: 210 }, (_, index) => file(`file-${index}.txt`))];
  directories[`${ROOT}/dir`] = [];
  render(<FileTree selectedProject={project()} />);
  const firstRow = await screen.findByText('file-0.txt');
  const [top, , bottom] = FakeIntersectionObserver.all;
  assert.equal(FakeIntersectionObserver.all.length, 3);
  assert.ok(!screen.queryByText('file-209.txt'));

  // Scrolled to the end: the last rows appear, the first make way for a box as high as they were.
  const topBox = firstRow.closest('.select-none')!.parentElement!;
  act(() => {
    bottom.report(true, 1_350);
    top.report(false, 2_640);
  });
  assert.ok(screen.getByText('file-209.txt'));
  assert.ok(!screen.queryByText('file-0.txt'));
  assert.equal(topBox.style.height, '2640px');

  // A folder that is open keeps its rows, however far away it is.
  act(() => top.report(true, 2_640));
  fireEvent.click(screen.getByText('dir'));
  act(() => top.report(false, 90_000));
  assert.ok(screen.getByText('dir'));
  fireEvent.click(screen.getByText('dir'));
  assert.ok(!screen.queryByText('dir'));
  assert.equal(topBox.style.height, '2640px', 'closed again, it takes the room of its rows alone');

  // Hiding the tab reports no height; what was drawn stays.
  act(() => bottom.report(false, 0));
  assert.ok(screen.getByText('file-209.txt'));
});

test('a search shows matches under their folders, and clearing it brings the project back', async () => {
  searchResult.entries = [file('lib/a/match.ts'), folder('lib/match')];
  directories[`${ROOT}/lib/match`] = [file('lib/match/inside.ts')];
  render(<FileTree selectedProject={project()} />);
  await screen.findByText('README.md');

  const box = screen.getByPlaceholderText('fileTree.searchPlaceholder');
  fireEvent.change(box, { target: { value: 'match' } });
  await screen.findByText('match.ts');
  assert.ok(screen.getByText('lib'));
  assert.ok(screen.getByText('a'));
  assert.ok(!screen.queryByText('README.md'));

  // A folder that matched by its own name opens to its real content.
  fireEvent.click(screen.getByText('match'));
  await screen.findByText('inside.ts');

  fireEvent.change(box, { target: { value: '' } });
  await screen.findByText('README.md');
  assert.ok(!screen.queryByText('match.ts'));
});

test('a search says why matches may be missing, and asks again while the server still looks', async () => {
  searchResult = { entries: [], hasMore: false, coverage: 'indexing' };
  render(<FileTree selectedProject={project()} />);
  await screen.findByText('README.md');
  fireEvent.change(screen.getByPlaceholderText('fileTree.searchPlaceholder'), { target: { value: 'late' } });
  await waitFor(() => assert.match(screen.getByRole('status').textContent ?? '', /^Still searching/));

  searchResult = { entries: [file('late.ts')], hasMore: true, coverage: 'complete' };
  await screen.findByText('late.ts', undefined, { timeout: 2_000 });
  assert.match(screen.getByRole('status').textContent ?? '', /first matches/);
});
