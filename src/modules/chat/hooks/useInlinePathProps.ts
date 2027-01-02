import { useContext } from 'react';
import type { HTMLAttributes, KeyboardEvent, MouseEvent } from 'react';

import { InlinePathContext } from '@/modules/chat/context/InlinePathContext';
import { useOpenFileReference } from '@/modules/chat/hooks/useOpenFileReference';
import { usePathMenuTrigger } from '@/modules/chat/hooks/usePathMenuTrigger';
import { parseInlinePath } from '@/shared/fileReference';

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
  const menuTrigger = usePathMenuTrigger(reference);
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
    ...menuTrigger,
  };
}
