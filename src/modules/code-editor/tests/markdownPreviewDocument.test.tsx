import assert from 'node:assert/strict';

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, test, vi } from 'vitest';

import type { CodeEditorFile } from '@/shared/types';

/** What the editor tells its preview about the open file, and when it leaves the preview. */

const openFileInEditor = vi.fn();
vi.mock('@/modules/command-palette', () => ({
  usePaletteOps: () => ({ openFileInEditor, openSettings: () => undefined }),
}));
vi.mock('@/shared/context/ThemeContext', () => ({ useTheme: () => ({ isDarkMode: false }) }));
vi.mock('@/shared/api', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  api: {
    readFile: async () => ({
      ok: true,
      json: async () => ({ content: '# 标题\n\n[下一篇](next.md)', path: 'D:\\app\\docs\\a.md' }),
    }),
  },
}));

const { default: CodeEditor } = await import('@/modules/code-editor/CodeEditor');

const file = (line: number | null = null): CodeEditorFile => ({
  name: 'a.md', path: 'docs/a.md', projectId: 'p1', diffInfo: null, line,
});
const openPreview = async () => {
  fireEvent.click(await screen.findByTitle(/previewMarkdown|Preview/i));
  return screen.findByRole('link', { name: '下一篇' });
};

// jsdom lays nothing out, and CodeMirror measures text to scroll to a line.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

beforeEach(() => openFileInEditor.mockReset());

test('links start from where the server read the file, not from the name it was opened by', async () => {
  render(<CodeEditor file={file()} onClose={() => undefined} />);
  fireEvent.click(await openPreview());
  assert.deepEqual(openFileInEditor.mock.calls, [['D:\\app\\docs\\next.md', null]]);
  assert.ok(screen.getByTitle('D:\\app\\docs\\a.md'), 'the header shows that path too');
});

test('a file opened at a line leaves the preview, which has no lines', async () => {
  const { rerender } = render(<CodeEditor file={file()} onClose={() => undefined} />);
  await openPreview();

  rerender(<CodeEditor file={file()} onClose={() => undefined} />);
  assert.ok(screen.getByRole('link', { name: '下一篇' }), 'opened again without a line, it stays');

  rerender(<CodeEditor file={file(3)} onClose={() => undefined} />);
  await waitFor(() => assert.ok(document.querySelector('.cm-editor')));
  await waitFor(() => assert.match(document.querySelector('.cm-activeLine')?.textContent ?? '', /下一篇/));
});
