import { useMemo } from 'react';
import type { Components } from 'react-markdown';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';

import { createDocumentLinkComponents } from '@/modules/code-editor/markdown/documentLinks';
import MarkdownCodeBlock from '@/modules/code-editor/markdown/MarkdownCodeBlock';
import { keepFileUrl } from '@/shared/fileReference';
import { normalizeLatexDelimiters } from '@/shared/latexDelimiters';
import type { MarkdownPreviewDocument } from '@/shared/types';

type MarkdownPreviewProps = {
  content: string;
  /** Where `content` is on disk; absent for a text that is no file yet. */
  sourceFile?: MarkdownPreviewDocument;
};

const markdownPreviewComponents: Components = {
  code: MarkdownCodeBlock,
  // MarkdownCodeBlock renders its own highlighted <pre>; passthrough prevents a
  // second Typography-styled <pre> shell from framing it.
  pre: ({ children }) => <>{children}</>,
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-4 border-gray-300 pl-4 italic text-gray-600 dark:border-gray-600 dark:text-gray-400">
      {children}
    </blockquote>
  ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="min-w-full border-collapse border border-gray-200 dark:border-gray-700">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-gray-50 dark:bg-gray-800">{children}</thead>,
  th: ({ children }) => (
    <th className="border border-gray-200 px-3 py-2 text-left text-sm font-semibold dark:border-gray-700">{children}</th>
  ),
  td: ({ children }) => (
    <td className="border border-gray-200 px-3 py-2 align-top text-sm dark:border-gray-700">{children}</td>
  ),
};

/** Used by the prd-editor module, and by CodeEditorSurface inside code-editor, to render markdown source as formatted preview output. */
export default function MarkdownPreview({ content, sourceFile }: MarkdownPreviewProps) {
  const components = useMemo(
    () => ({ ...markdownPreviewComponents, ...createDocumentLinkComponents(sourceFile) }),
    [sourceFile],
  );
  const remarkPlugins = useMemo(() => [remarkGfm, [remarkMath, { singleDollarTextMath: false }]] as any, []);
  const rehypePlugins = useMemo(() => [rehypeKatex], []);
  // remark-math only knows `$$`. The TeX delimiters `\(…\)` and `\[…\]` are
  // rewritten to it first, the same way chat messages are, so a file reads the
  // same in the preview as it does when an agent quotes it.
  const source = useMemo(() => normalizeLatexDelimiters(content), [content]);

  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      rehypePlugins={rehypePlugins}
      components={components}
      urlTransform={keepFileUrl}
    >
      {source}
    </ReactMarkdown>
  );
}
