import { useCallback, useRef } from 'react';

import { api } from '@/shared/api';
import { toProjectRelative } from '@/shared/fileReference';
import type { Project } from '@/shared/types';

// `diffInfo` is intentionally `any` so this resolver can wrap editor handlers
// that expect a concrete diff payload type as well as generic callers.
type OnFileOpen = (filePath: string, diffInfo?: any, line?: number | null) => void;

const normalize = (value: string): string => value.replace(/\\/g, '/');

type ResolvedReference = { path: string; type: 'file' | 'directory' } | { path: null; type: null };

const NOT_FOUND: ResolvedReference = { path: null, type: null };

// References inside chat messages are bare basenames (`foo.ts`), partial paths
// (`utils/foo.ts`) or full ones; only the server knows which file or folder
// each of them means, on a machine whose system may not be this browser's.
const findReference = async (projectId: string | undefined, ref: string): Promise<ResolvedReference> => {
  if (!projectId || !ref) {
    return NOT_FOUND;
  }
  try {
    const response = await api.resolveFileReference(projectId, ref);
    return response.ok ? await response.json() as ResolvedReference : NOT_FOUND;
  } catch {
    return NOT_FOUND;
  }
};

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

  return useCallback(
    (filePath: string, diffInfo?: any, line?: number | null) => {
      // Normalized once and used for every outcome: a reference picked up from
      // link text can carry surrounding whitespace, which the API would take as
      // part of the filename and answer with a 404.
      const ref = normalize(filePath).trim();
      const request = ++requestRef.current;
      void findReference(projectId, ref).then(({ path, type }) => {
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
