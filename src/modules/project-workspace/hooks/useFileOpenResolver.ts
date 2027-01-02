import { useCallback, useEffect, useRef } from 'react';

import { findFileReference } from '@/shared/api';
import { toProjectRelative } from '@/shared/fileReference';
import type { Project } from '@/shared/types';

// `diffInfo` is intentionally `any` so this resolver can wrap editor handlers
// that expect a concrete diff payload type as well as generic callers.
type OnFileOpen = (filePath: string, diffInfo?: any, line?: number | null) => void;

/**
 * Wraps an `onFileOpen` handler so a file reference is looked up by the server
 * before it is opened in the in-app editor. A folder of the project goes to
 * `onDirectoryOpen`, by its path from the project root. What cannot be placed
 * opens in the editor as it was written, which then says what is wrong with it.
 */
export function useFileOpenResolver(
  selectedProject: Project | null | undefined,
  onFileOpen: OnFileOpen,
  onDirectoryOpen: (directoryPath: string) => void,
): OnFileOpen {
  const projectId = selectedProject?.projectId;
  const projectRoot = selectedProject?.fullPath || selectedProject?.path || '';
  // Counts the references asked for: a slow answer must not replace what was
  // opened after it.
  const requestRef = useRef(0);
  // Nor may one from the project that was open before.
  useEffect(() => {
    requestRef.current += 1;
  }, [projectId]);

  return useCallback(
    (filePath: string, diffInfo?: any, line?: number | null) => {
      // Normalized once and used for every outcome: a reference picked up from
      // link text can carry surrounding whitespace, which the API would take as
      // part of the filename and answer with a 404.
      const ref = filePath.trim();
      const request = ++requestRef.current;
      void findFileReference(projectId, ref).then(({ path, type }) => {
        if (request !== requestRef.current) {
          return;
        }
        const directory = type === 'directory' ? toProjectRelative(path, projectRoot) : null;
        if (directory !== null) {
          onDirectoryOpen(directory);
          return;
        }
        onFileOpen(path ?? ref, diffInfo, line);
      });
    },
    [projectId, projectRoot, onFileOpen, onDirectoryOpen],
  );
}
