import { useMemo } from 'react';

import { useProjectFileSearch } from '@/shared/hooks/useProjectFileSearch';

export type FileResult = {
  path: string;
  name: string;
};

const MAX_FILES = 500;
const TYPING_PAUSE_MS = 150;

/** The project files matching the palette's search text, or the first ones while it is empty. Used by CommandPalette. */
export function useFilesSource(projectId: string | undefined, query: string, enabled: boolean): FileResult[] {
  const { result } = useProjectFileSearch({
    projectId: enabled ? projectId : undefined,
    query: query.trim(),
    match: 'path',
    limit: MAX_FILES,
    delayMs: TYPING_PAUSE_MS,
  });

  return useMemo(
    () => (result?.entries ?? []).map(({ path, name }) => ({ path, name })),
    [result],
  );
}
