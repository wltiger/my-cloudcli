import { usePaletteOps } from '@/modules/command-palette';
import type { FileReference } from '@/shared/fileReference';

/** Opens what a message names: a trailing slash makes it a folder, unless the server finds otherwise. */
export function useOpenFileReference(): (reference: FileReference) => void {
  const { openFileInEditor, openDirectory } = usePaletteOps();
  return ({ path, line }) => {
    if (/[\\/]$/.test(path)) {
      openDirectory(path);
      return;
    }
    openFileInEditor(path, line);
  };
}
