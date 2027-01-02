import { useContext } from 'react';
import type { HTMLAttributes, KeyboardEvent, MouseEvent, ReactNode } from 'react';

import { InlinePathContext } from '@/modules/chat/context/InlinePathContext';
import { usePaletteOps } from '@/modules/command-palette';
import { parseInlinePath } from '@/shared/fileReference';
import type { FileReference } from '@/shared/fileReference';

/** Opens what a message names: a trailing slash makes it a folder, unless the server finds otherwise. */
function useOpenFileReference() {
  const { openFileInEditor, openDirectory } = usePaletteOps();
  return ({ path, line }: FileReference) => {
    if (/[\\/]$/.test(path)) {
      openDirectory(path);
      return;
    }
    openFileInEditor(path, line);
  };
}

type FileReferenceLinkProps = {
  href: string;
  reference: FileReference;
  children?: ReactNode;
};

/** A link to a file or folder on this machine. Used by the chat's Markdown renderer. */
export function FileReferenceLink({ href, reference, children }: FileReferenceLinkProps) {
  const openFileReference = useOpenFileReference();
  return (
    <a
      href={href}
      className="cursor-pointer text-blue-600 hover:underline dark:text-blue-400"
      onClick={(event) => {
        event.preventDefault();
        openFileReference(reference);
      }}
    >
      {children}
    </a>
  );
}

/**
 * What makes inline code that names a file open it; nothing for any other code.
 * Used by the chat's Markdown renderer on its `<code>`. A button rather than a
 * link, so that the text can still be selected with the mouse, and so that a
 * quote around it leaves the click to it.
 */
export function useInlinePathProps(text: string | null): HTMLAttributes<HTMLElement> {
  const isControl = useContext(InlinePathContext);
  const openFileReference = useOpenFileReference();
  const reference = isControl && text !== null ? parseInlinePath(text) : null;
  if (!reference) {
    return {};
  }
  return {
    role: 'button',
    tabIndex: 0,
    onClick: (event: MouseEvent<HTMLElement>) => {
      // Dragging over the path to select some of it ends in a click too.
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) {
        return;
      }
      openFileReference(reference);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openFileReference(reference);
      }
    },
  };
}
