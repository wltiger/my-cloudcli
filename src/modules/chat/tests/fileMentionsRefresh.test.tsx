import assert from 'node:assert/strict';

import { act, renderHook, waitFor } from '@testing-library/react';
import type { KeyboardEvent, RefObject } from 'react';
import { test, vi } from 'vitest';

import type { Project } from '@/shared/types';

/**
 * The `@` dropdown asks the server for matches, so a project of any size works
 * and a file added a moment ago (an upload, an agent edit, a terminal command,
 * #1367) is offered without a page reload or a project switch.
 */

const searchFiles = vi.fn();

vi.mock('@/shared/api', () => ({
  api: { searchFiles: (...args: unknown[]) => searchFiles(...args) },
}));

const { useFileMentions } = await import('@/modules/chat/hooks/useFileMentions');

const ROOT = '/home/user/project';
const project: Project = { projectId: 'p1', displayName: 'project', fullPath: ROOT };

const searchResponse = (paths: string[], coverage = 'complete') => ({
  ok: true,
  json: async () => ({
    entries: paths.map((path) => ({
      type: 'file', name: path.split('/').pop(), path: `${ROOT}/${path}`, relativePath: path,
    })),
    hasMore: false,
    coverage,
  }),
});

// A reply the test resolves by hand, to hold a request in flight.
const deferredResponse = () => {
  let resolve: (paths: string[]) => void = () => {};
  const promise = new Promise<ReturnType<typeof searchResponse>>((resolvePromise) => {
    resolve = (paths) => resolvePromise(searchResponse(paths));
  });
  return { promise, resolve };
};

const keyEvent = (key: string) =>
  ({ key, preventDefault: () => {} }) as unknown as KeyboardEvent<HTMLTextAreaElement>;

const requestedQueries = () => searchFiles.mock.calls.map(([, search]) => (search as { query: string }).query);

const renderMentions = () => {
  const textareaRef: RefObject<HTMLTextAreaElement> = { current: null };
  const setInput = vi.fn();
  const hook = renderHook(
    ({ input }: { input: string }) =>
      useFileMentions({ selectedProject: project, input, setInput, textareaRef }),
    { initialProps: { input: '' } },
  );

  // Mirrors the composer: the input changes and the caret follows it.
  const type = (input: string) => {
    hook.rerender({ input });
    act(() => {
      hook.result.current.setCursorPosition(input.length);
    });
  };

  const shownPaths = () => hook.result.current.filteredFiles.map((file) => file.path);

  return { ...hook, type, shownPaths, setInput };
};

test('nothing is requested until `@` is typed, then each query is searched on the server', async () => {
  searchFiles.mockReset();
  searchFiles.mockResolvedValueOnce(searchResponse(['a.txt', 'src/b.txt']));
  searchFiles.mockResolvedValue(searchResponse(['src/uploaded.txt']));

  const { type, shownPaths, result, setInput } = renderMentions();
  assert.equal(searchFiles.mock.calls.length, 0);

  type('@');
  await waitFor(() => assert.deepEqual(shownPaths(), ['a.txt', 'src/b.txt']));
  type('@upl');
  await waitFor(() => assert.deepEqual(shownPaths(), ['src/uploaded.txt']));
  assert.deepEqual(requestedQueries(), ['', 'upl']);

  act(() => {
    result.current.handleFileMentionsKeyDown(keyEvent('Enter'));
  });
  assert.equal(setInput.mock.calls[0][0], 'src/uploaded.txt ');
});

test('while a reply is on its way, only files that match what was typed stay offered', async () => {
  searchFiles.mockReset();
  searchFiles.mockResolvedValueOnce(searchResponse(['a.txt', 'b.txt']));
  const pending = deferredResponse();
  searchFiles.mockReturnValueOnce(pending.promise);

  const { type, shownPaths } = renderMentions();
  type('@');
  await waitFor(() => assert.deepEqual(shownPaths(), ['a.txt', 'b.txt']));

  type('@b');
  assert.deepEqual(shownPaths(), ['b.txt']);

  await act(async () => {
    pending.resolve(['b.txt', 'lib/b.txt']);
  });
  await waitFor(() => assert.deepEqual(shownPaths(), ['b.txt', 'lib/b.txt']));
});

test('an older reply that lands after a newer one cannot overwrite it', async () => {
  searchFiles.mockReset();
  const older = deferredResponse();
  const newer = deferredResponse();
  searchFiles.mockReturnValueOnce(older.promise);
  searchFiles.mockReturnValueOnce(newer.promise);

  const { type, shownPaths } = renderMentions();
  type('@n');
  await waitFor(() => assert.equal(searchFiles.mock.calls.length, 1));
  type('@ne');
  await waitFor(() => assert.equal(searchFiles.mock.calls.length, 2));

  // The newer request superseded the older one.
  assert.equal((searchFiles.mock.calls[0][2] as { signal: AbortSignal }).signal.aborted, true);

  await act(async () => {
    newer.resolve(['newer.txt']);
  });
  await waitFor(() => assert.deepEqual(shownPaths(), ['newer.txt']));
  await act(async () => {
    older.resolve(['new-older.txt']);
  });
  assert.deepEqual(shownPaths(), ['newer.txt']);
});

test('a reply that lands after Escape neither re-opens the dropdown nor takes the next Enter', async () => {
  searchFiles.mockReset();
  const pending = deferredResponse();
  searchFiles.mockReturnValueOnce(pending.promise);
  searchFiles.mockResolvedValue(searchResponse(['new.txt']));

  const { result, type, shownPaths } = renderMentions();
  type('mail me at foo@');
  await waitFor(() => assert.equal(searchFiles.mock.calls.length, 1));
  assert.equal(result.current.showFileDropdown, true);

  act(() => {
    result.current.handleFileMentionsKeyDown(keyEvent('Escape'));
  });
  await act(async () => {
    pending.resolve(['a.txt']);
    await new Promise((resolveTimeout) => setTimeout(resolveTimeout, 0));
  });

  // Still dismissed, so the next Enter reaches the composer and sends the message.
  assert.equal(result.current.showFileDropdown, false);
  let enterHandled = true;
  act(() => {
    enterHandled = result.current.handleFileMentionsKeyDown(keyEvent('Enter'));
  });
  assert.equal(enterHandled, false);

  // Typing on inside the query re-opens the dropdown, which searches again.
  type('mail me at foo@ne');
  await waitFor(() => assert.deepEqual(shownPaths(), ['new.txt']));
});

test('the highlight is dropped when a new reply changes the rows, and kept when it does not', async () => {
  searchFiles.mockReset();
  searchFiles.mockResolvedValueOnce(searchResponse(['a.txt', 'b.txt'], 'indexing'));
  const same = deferredResponse();
  searchFiles.mockReturnValueOnce(same.promise);

  const { result, type, shownPaths } = renderMentions();
  type('@');
  await waitFor(() => assert.deepEqual(shownPaths(), ['a.txt', 'b.txt']));
  act(() => {
    result.current.handleFileMentionsKeyDown(keyEvent('ArrowDown'));
  });
  assert.equal(result.current.selectedFileIndex, 0);

  // The server was still reading the project, so the search repeats by itself.
  await waitFor(() => assert.equal(searchFiles.mock.calls.length, 2), { timeout: 2_000 });
  await act(async () => {
    same.resolve(['a.txt', 'b.txt']);
  });
  assert.equal(result.current.selectedFileIndex, 0);

  searchFiles.mockResolvedValueOnce(searchResponse(['0.txt', 'a.txt']));
  type('@.txt');
  await waitFor(() => assert.deepEqual(shownPaths(), ['0.txt', 'a.txt']));
  assert.equal(result.current.selectedFileIndex, -1);
});
