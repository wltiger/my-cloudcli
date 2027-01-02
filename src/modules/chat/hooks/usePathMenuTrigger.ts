import { useContext, useEffect, useRef } from 'react';
import type { HTMLAttributes, MouseEvent, TouchEvent } from 'react';

import { PathMenuContext } from '@/modules/chat/context/PathMenuContext';
import { isSelectionIn } from '@/modules/chat/utils/selectionIn';
import { LeaveFullscreenContext } from '@/shared/context/LeaveFullscreenContext';
import type { FileReference } from '@/shared/types';

const LONG_PRESS_DURATION_MS = 500;
// A press that drifts further than this is a scroll, not a long press.
const LONG_PRESS_MOVE_TOLERANCE_PX = 10;

/**
 * What an element needs to open the menu of the path it shows: on a right
 * click, and on a long press where there is no right button. The same timing as
 * the file tree's menu. Used by the chat's file links and inline paths, in replies and in questions.
 */
export function usePathMenuTrigger(reference: FileReference | null): HTMLAttributes<HTMLElement> {
  const openMenu = useContext(PathMenuContext);
  const leaveFullscreen = useContext(LeaveFullscreenContext);
  const longPressTimerRef = useRef<number | null>(null);
  // Where the finger went down, or null when none is down.
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  // The press under way has opened the menu, so its release must do nothing.
  const didLongPressRef = useRef(false);
  // Whether text was already selected when the right button went down; null
  // without such a press. macOS selects the word under the pointer itself.
  const wasSelectedRef = useRef<boolean | null>(null);

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };
  useEffect(() => cancelLongPress, []);

  if (!openMenu || !reference) {
    return {};
  }

  return {
    // Stops iOS from showing its own preview and menu during the long press.
    style: { WebkitTouchCallout: 'none' },
    onMouseDown: (event: MouseEvent<HTMLElement>) => {
      const opensMenu = event.button === 2 || (event.button === 0 && event.ctrlKey);
      wasSelectedRef.current = opensMenu ? isSelectionIn(event.currentTarget) : null;
    },
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      const wasSelected = wasSelectedRef.current ?? isSelectionIn(event.currentTarget);
      wasSelectedRef.current = null;
      if (touchStartRef.current) {
        // Android asks for its menu during a long press, before or after the timer here.
        event.preventDefault();
        cancelLongPress();
        if (!didLongPressRef.current) {
          didLongPressRef.current = true;
          openMenu({ reference, leaveFullscreen, ...touchStartRef.current });
        }
        return;
      }
      // Already answered by the quote menu, or selected text the user wants to copy.
      if (event.defaultPrevented || event.shiftKey || wasSelected) {
        return;
      }
      event.preventDefault();
      openMenu({ reference, leaveFullscreen, x: event.clientX, y: event.clientY });
    },
    onTouchStart: (event: TouchEvent<HTMLElement>) => {
      cancelLongPress();
      didLongPressRef.current = false;
      touchStartRef.current = null;
      if (event.touches.length !== 1) {
        return;
      }
      const start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      touchStartRef.current = start;
      longPressTimerRef.current = window.setTimeout(() => {
        longPressTimerRef.current = null;
        didLongPressRef.current = true;
        openMenu({ reference, leaveFullscreen, ...start });
      }, LONG_PRESS_DURATION_MS);
    },
    onTouchMove: (event: TouchEvent<HTMLElement>) => {
      const start = touchStartRef.current;
      const touch = event.touches[0];
      if (start && touch && (
        Math.abs(touch.clientX - start.x) > LONG_PRESS_MOVE_TOLERANCE_PX
        || Math.abs(touch.clientY - start.y) > LONG_PRESS_MOVE_TOLERANCE_PX
      )) {
        cancelLongPress();
      }
    },
    onTouchEnd: (event: TouchEvent<HTMLElement>) => {
      cancelLongPress();
      touchStartRef.current = null;
      if (didLongPressRef.current) {
        // No click follows: it would open the file, and close the menu as a click beside it.
        event.preventDefault();
        didLongPressRef.current = false;
      }
    },
    onTouchCancel: () => {
      cancelLongPress();
      touchStartRef.current = null;
      didLongPressRef.current = false;
    },
  };
}
