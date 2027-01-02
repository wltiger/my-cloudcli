import { useContext } from 'react';

import { usePaletteOps } from '@/modules/command-palette';
import { LeaveFullscreenContext } from '@/shared/context/LeaveFullscreenContext';
import type { FileReference } from '@/shared/types';

/** Below this width the editor covers the whole window, as in `useDeviceSettings`. */
const DOCKED_EDITOR_MIN_WIDTH_PX = 768;

/**
 * Opens what a message names: a trailing slash makes it a folder, unless the
 * server finds otherwise. A fullscreen message or question is left first, as
 * the editor beside it and the file tree would open behind it. On a phone the
 * editor opens on top, and closing it leads back to what was being read.
 * `leaveFullscreen` is for a menu, which is itself outside the surface.
 */
export function useOpenFileReference(leaveFullscreen?: (() => void) | null): (reference: FileReference) => void {
  const { openFileInEditor, openDirectory } = usePaletteOps();
  const leaveSurroundingFullscreen = useContext(LeaveFullscreenContext);
  const leave = leaveFullscreen ?? leaveSurroundingFullscreen;
  return ({ path, line }) => {
    const isFolder = /[\\/]$/.test(path);
    if (isFolder || window.innerWidth >= DOCKED_EDITOR_MIN_WIDTH_PX) {
      leave?.();
    }
    if (isFolder) {
      openDirectory(path);
      return;
    }
    openFileInEditor(path, line);
  };
}
