import type { MouseEvent } from 'react';
import type { Components } from 'react-markdown';

import { DocumentImage } from '@/modules/code-editor/markdown/DocumentImage';
import { decodeFileHref, fromDocument, isExternalHref, parseFileHref } from '@/shared/fileReference';
import type { MarkdownPreviewDocument } from '@/shared/types';

const LINK_CLASS_NAME = 'text-blue-600 hover:underline dark:text-blue-400';

/** The name GitHub gives a heading's anchor: lower case, no punctuation, a dash for each space. */
const headingName = (text: string): string => (
  text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-')
);

/** Scrolls to what `#name` names in the preview the link is in: a footnote by its id, else a heading. */
function scrollToAnchor(event: MouseEvent<HTMLAnchorElement>, name: string): void {
  const preview = event.currentTarget.closest('.prose');
  if (!preview || !name) {
    return;
  }
  const seenNames = new Map<string, number>();
  const target = Array.from(preview.querySelectorAll('[id]')).find((element) => element.id === name)
    ?? Array.from(preview.querySelectorAll('h1, h2, h3, h4, h5, h6')).find((heading) => {
      const ownName = headingName(heading.textContent ?? '');
      const repeats = seenNames.get(ownName) ?? 0;
      seenNames.set(ownName, repeats + 1);
      // The second heading of the same name is `name-1`.
      return (repeats > 0 ? `${ownName}-${repeats}` : ownName) === name.toLowerCase();
    });
  target?.scrollIntoView({ block: 'start' });
}

/**
 * The link and image renderers of the Markdown preview (fork). Both read a
 * local address from the folder of `sourceFile`. Without one (a PRD is no file
 * yet) there is nothing to read from, so only the text of a local link and the
 * description of a local image are shown.
 */
export function createDocumentLinkComponents(sourceFile?: MarkdownPreviewDocument): Components {
  return {
    a: ({ href, children }) => {
      if (href?.startsWith('#')) {
        return (
          <a
            href={href}
            className={LINK_CLASS_NAME}
            onClick={(event) => {
              event.preventDefault();
              scrollToAnchor(event, decodeFileHref(href.slice(1)));
            }}
          >
            {children}
          </a>
        );
      }
      if (isExternalHref(href)) {
        return (
          <a href={href} className={LINK_CLASS_NAME} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        );
      }
      if (!href || !sourceFile) {
        return <>{children}</>;
      }
      return (
        <a
          href={href}
          className={LINK_CLASS_NAME}
          onClick={(event) => {
            event.preventDefault();
            const { path, line } = parseFileHref(href);
            sourceFile.onOpenFile(fromDocument(path, sourceFile.path), line);
          }}
        >
          {children}
        </a>
      );
    },
    img: ({ src, alt, title }) => (
      typeof src === 'string' && src
        ? <DocumentImage src={src} alt={alt ?? ''} title={title} sourceFile={sourceFile} />
        : null
    ),
  };
}
