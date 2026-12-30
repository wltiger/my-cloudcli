import { useEffect, useRef, useState } from 'react';

import { api, readApiJson } from '@/shared/api';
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

type UseProjectFileSearchResult = {
  /** The last reply, which stays until the next one arrives. */
  result: FileSearchResult | null;
  /** The current query has had no reply yet, not even a failure. */
  isPending: boolean;
};

/**
 * Searches a whole project's files on the server, whatever its size. While the
 * server is still reading a large project the search repeats by itself.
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
}: UseProjectFileSearchArgs): UseProjectFileSearchResult {
  // Kept with its project, so one project's matches never show in another.
  const [found, setFound] = useState<{ projectId: string; result: FileSearchResult } | null>(null);
  // The search last answered: until it catches up, `found` is about older text.
  const [answered, setAnswered] = useState<{ projectId: string; query: string } | null>(null);
  const searchedRefreshKeyRef = useRef(refreshKey);

  useEffect(() => {
    if (!projectId) {
      setFound(null);
      setAnswered(null);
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
        const result = await readApiJson<FileSearchResult>(response);
        if (controller.signal.aborted) {
          return;
        }
        searchedRefreshKeyRef.current = refreshKey;
        setFound({ projectId, result });
        setAnswered({ projectId, query });
        if (result.coverage === 'indexing') {
          timer = setTimeout(() => void search(), STILL_INDEXING_RETRY_MS);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setAnswered({ projectId, query });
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

  return {
    result: found && found.projectId === projectId ? found.result : null,
    isPending: projectId !== undefined && (answered?.projectId !== projectId || answered.query !== query),
  };
}
