import { useEffect, useRef, useState } from 'react';

import { api } from '@/shared/api';
import type { FileSearchResult } from '@/shared/types';

const STILL_INDEXING_RETRY_MS = 1_000;

type UseProjectFileSearchArgs = {
  /** `undefined` turns the search off and drops its result. */
  projectId: string | undefined;
  query: string;
  match: 'name' | 'path';
  limit: number;
  /** How long typing has to pause before a request goes out. */
  delayMs?: number;
  /** A new value searches again on freshly read folders, after a change made in the UI. */
  refreshKey?: number;
  onError?: (message: string) => void;
};

/**
 * Searches a whole project's files on the server, whatever its size. The last
 * result stays until the next one arrives, and while the server is still reading
 * a large project the search repeats by itself.
 *
 * Used by the Files tab, the composer's `@` mentions and the command palette.
 */
export function useProjectFileSearch({
  projectId,
  query,
  match,
  limit,
  delayMs = 0,
  refreshKey = 0,
  onError,
}: UseProjectFileSearchArgs): FileSearchResult | null {
  const [found, setFound] = useState<{ projectId: string; result: FileSearchResult } | null>(null);
  const searchedRefreshKeyRef = useRef(refreshKey);

  useEffect(() => {
    if (!projectId) {
      setFound(null);
      return;
    }

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    const search = async () => {
      try {
        const response = await api.searchFiles(projectId, {
          query,
          match,
          limit,
          refresh: searchedRefreshKeyRef.current !== refreshKey,
        }, { signal: controller.signal });
        const body = await response.json() as FileSearchResult & { error?: string };
        if (controller.signal.aborted) {
          return;
        }
        if (!response.ok) {
          throw new Error(body.error || 'Unable to search this project.');
        }
        searchedRefreshKeyRef.current = refreshKey;
        setFound({ projectId, result: body });
        if (body.coverage === 'indexing') {
          timer = setTimeout(() => void search(), STILL_INDEXING_RETRY_MS);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          onError?.((error as Error).message);
        }
      }
    };

    timer = setTimeout(() => void search(), delayMs);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [delayMs, limit, match, onError, projectId, query, refreshKey]);

  return found && found.projectId === projectId ? found.result : null;
}
