import { useContext } from 'react';
import type { HTMLAttributes, KeyboardEvent, MouseEvent } from 'react';

import { FilePathContext } from '@/modules/chat/context/FilePathContext';
import { useOpenFileReference } from '@/modules/chat/hooks/useOpenFileReference';
import { usePathMenuTrigger } from '@/modules/chat/hooks/usePathMenuTrigger';
import { isSelectionIn } from '@/modules/chat/utils/selectionIn';
import { parseInlinePath } from '@/shared/fileReference';

/**
 * What makes inline code that names a file open it; nothing for any other code.
 * Used by the chat's Markdown renderer on its `<code>`. A button rather than a
 * link, so that the text can still be selected with the mouse, and so that a
 * quote around it leaves the click to it.
 */
export function useInlinePathProps(text: string | null): HTMLAttributes<HTMLElement> {
  const isControl = useContext(FilePathContext);
  const openFileReference = useOpenFileReference();
  const reference = isControl && text !== null ? parseInlinePath(text) : null;
  const menuTrigger = usePathMenuTrigger(reference);
  if (!reference) {
    return {};
  }
  return {
    role: 'button',
    tabIndex: 0,
    onClick: (event: MouseEvent<HTMLElement>) => {
      // Dragging over the path to select some of it ends in a click too.
      if (!isSelectionIn(event.currentTarget)) {
        openFileReference(reference);
      }
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        // In a question, the panel around it would take the key as "send".
        event.stopPropagation();
        openFileReference(reference);
      }
    },
    ...menuTrigger,
  };
}
