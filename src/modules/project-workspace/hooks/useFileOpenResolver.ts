import { useCallback } from 'react';

import { api } from '@/shared/api';
import type { Project } from '@/shared/types';

// `diffInfo` is intentionally `any` so this resolver can wrap editor handlers
// that expect a concrete diff payload type as well as generic callers.
type OnFileOpen = (filePath: string, diffInfo?: any, line?: number | null) => void;

const normalize = (value: string): string => value.replace(/\\/g, '/');

// Backslashes are already normalized above, so a Windows path arrives as
// `C:/…`; counting it as absolute lets a Windows server resolve it as-is and a
// POSIX one answer an honest 404 instead of opening some other file.
const isAbsoluteRef = (value: string): boolean => /^(\/|[A-Za-z]:\/)/.test(value);

// References inside chat messages are often bare basenames (`foo.ts`) or partial
// paths (`utils/foo.ts`) rather than full paths; the server looks for the file
// they mean in the whole project.
const findProjectFile = async (projectId: string | undefined, ref: string): Promise<string | null> => {
  if (!projectId || !ref) {
    return null;
  }
  try {
    const response = await api.resolveFileReference(projectId, ref);
    return response.ok ? ((await response.json()) as { path: string | null }).path : null;
  } catch {
    return null;
  }
};

/**
 * Wraps an `onFileOpen` handler so a possibly bare/partial file reference is
 * resolved against the project's files before the file is opened in the in-app
 * editor.
 */
export function useFileOpenResolver(
  selectedProject: Project | null | undefined,
  onFileOpen: OnFileOpen,
): OnFileOpen {
  const projectId = selectedProject?.projectId;

  return useCallback(
    (filePath: string, diffInfo?: any, line?: number | null) => {
      // Normalized once and used for every outcome: a reference picked up from
      // link text can carry surrounding whitespace, which the API would take as
      // part of the filename and answer with a 404.
      const ref = normalize(filePath).trim();
      // An absolute path already names one exact file: matching it against the
      // tree can only send it somewhere else — `/home/user/.config/NOTES.md`
      // used to fall through to the filename match and silently open the
      // project's own `NOTES.md`. A path that exists is unaffected; one that no
      // longer does now reports that instead of opening a same-named file.
      if (isAbsoluteRef(ref)) {
        onFileOpen(ref, diffInfo, line);
        return;
      }
      void findProjectFile(projectId, ref).then((match) => {
        onFileOpen(match ?? ref, diffInfo, line);
      });
    },
    [projectId, onFileOpen],
  );
}
