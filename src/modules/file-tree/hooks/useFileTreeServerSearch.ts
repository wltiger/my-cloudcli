import { useMemo } from 'react';

import { useProjectFileSearch } from '@/shared/hooks/useProjectFileSearch';
import type { FileTreeNode } from '@/shared/types';
import { buildSearchTree } from '@/modules/file-tree/utils/fileSearchTree';

const SEARCH_LIMIT = 500;
const TYPING_PAUSE_MS = 200;

type UseFileTreeServerSearchArgs = {
  projectId: string | undefined;
  searchQuery: string;
  refreshKey: number;
  onError: (message: string) => void;
};

type UseFileTreeServerSearchResult = {
  /** The matches as a tree, or `null` while there is nothing to show instead of the project. */
  searchTree: FileTreeNode[] | null;
  /** Why the matches may not be all there are. */
  searchNotice: 'indexing' | 'capped' | 'limited' | null;
};

/** Searches the whole project on the server while the Files tab's search box holds text. Used by FileTree. */
export function useFileTreeServerSearch({
  projectId,
  searchQuery,
  refreshKey,
  onError,
}: UseFileTreeServerSearchArgs): UseFileTreeServerSearchResult {
  const query = searchQuery.trim();
  const { result } = useProjectFileSearch({
    projectId: query ? projectId : undefined,
    query,
    match: 'name',
    limit: SEARCH_LIMIT,
    delayMs: TYPING_PAUSE_MS,
    refreshKey,
    onError,
  });
  const searchTree = useMemo(() => (result ? buildSearchTree(result.entries) : null), [result]);

  return {
    searchTree,
    searchNotice: !result
      ? null
      : result.coverage !== 'complete' ? result.coverage : result.hasMore ? 'limited' : null,
  };
}
