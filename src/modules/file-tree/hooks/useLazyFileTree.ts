import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api, readApiJson } from '@/shared/api';
import type { FileTreeNode } from '@/shared/types';

/** Key of the project root among the loaded folders; every other key is a folder's absolute path. */
const ROOT = '';

type LoadedDirectories = ReadonlyMap<string, FileTreeNode[]>;

/** What was read so far, and for which project: another project's folders count as not read. */
type LoadedProject = {
  projectId: string | undefined;
  directories: LoadedDirectories;
  error: string | null;
};

const NOTHING_LOADED: LoadedDirectories = new Map();

type UseLazyFileTreeArgs = {
  projectId: string | undefined;
  showHidden: boolean;
  /** Search results to show instead of the project root; folders in them still load on demand. */
  searchTree: FileTreeNode[] | null;
  /** The open folders of whichever tree is shown. */
  expandedDirs: Set<string>;
  /** A new value reads the root and the open folders again. */
  refreshKey: number;
  onDirectoryError: (message: string) => void;
};

type UseLazyFileTreeResult = {
  /** The tree to draw. A folder without `children` has not been read yet. */
  files: FileTreeNode[];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
};

function attachLoadedChildren(nodes: FileTreeNode[], directories: LoadedDirectories): FileTreeNode[] {
  return nodes.map((node) => {
    const children = node.children ?? (node.type === 'directory' ? directories.get(node.path) : undefined);
    return children ? { ...node, children: attachLoadedChildren(children, directories) } : node;
  });
}

/** The open folders the user can see whose entries come from a server read, by whether that read is in. */
function collectOpenDirectories(
  roots: FileTreeNode[],
  expandedDirs: Set<string>,
  directories: LoadedDirectories,
): { loaded: string[]; missing: string[] } {
  const loaded: string[] = [];
  const missing: string[] = [];
  const visit = (nodes: FileTreeNode[]) => {
    for (const node of nodes) {
      if (node.type !== 'directory' || !expandedDirs.has(node.path)) {
        continue;
      }
      const readEntries = directories.get(node.path);
      if (!node.children) {
        (readEntries ? loaded : missing).push(node.path);
      }
      visit(node.children ?? readEntries ?? []);
    }
  };
  visit(roots);
  return { loaded, missing };
}

/**
 * Reads the project one folder at a time: the root at once, any other folder
 * when it is opened. Used by FileTree.
 */
export function useLazyFileTree({
  projectId,
  showHidden,
  searchTree,
  expandedDirs,
  refreshKey,
  onDirectoryError,
}: UseLazyFileTreeArgs): UseLazyFileTreeResult {
  // Everything read so far, kept with its project so that nothing of the last
  // project shows, or is read again, after a switch.
  const [loadedProject, setLoadedProject] = useState<LoadedProject>({
    projectId,
    directories: NOTHING_LOADED,
    error: null,
  });
  const isCurrentProject = loadedProject.projectId === projectId;
  const directories = isCurrentProject ? loadedProject.directories : NOTHING_LOADED;
  // A re-read keeps the tree on screen, unlike the first read; this turns the refresh icon.
  const [refreshing, setRefreshing] = useState(false);
  // The latest read of each folder. A newer one aborts it, so an older
  // response can never replace a newer list.
  const requestsRef = useRef(new Map<string, AbortController>());

  const roots = useMemo(() => searchTree ?? directories.get(ROOT) ?? [], [directories, searchTree]);
  const files = useMemo(() => attachLoadedChildren(roots, directories), [directories, roots]);
  const openDirectories = useMemo(
    () => collectOpenDirectories(roots, expandedDirs, directories),
    [directories, expandedDirs, roots],
  );
  const openDirectoriesRef = useRef(openDirectories);
  useEffect(() => {
    openDirectoriesRef.current = openDirectories;
  }, [openDirectories]);

  const updateDirectories = useCallback((
    update: (current: LoadedDirectories) => LoadedDirectories,
    readError?: { message: string | null },
  ) => {
    setLoadedProject((current) => {
      const isCurrent = current.projectId === projectId;
      return {
        projectId,
        directories: update(isCurrent ? current.directories : NOTHING_LOADED),
        error: readError ? readError.message : isCurrent ? current.error : null,
      };
    });
  }, [projectId]);

  const loadDirectory = useCallback(async (directoryPath: string, reportFailure: boolean) => {
    if (!projectId) {
      return;
    }
    requestsRef.current.get(directoryPath)?.abort();
    const controller = new AbortController();
    requestsRef.current.set(directoryPath, controller);

    let entries: FileTreeNode[] = [];
    let failure: string | null = null;
    try {
      const response = await api.listDirectory(projectId, directoryPath, showHidden, { signal: controller.signal });
      ({ entries } = await readApiJson<{ entries: FileTreeNode[] }>(response));
    } catch (caughtError) {
      failure = (caughtError as Error).message;
    }
    if (controller.signal.aborted) {
      return;
    }
    requestsRef.current.delete(directoryPath);

    // A folder that cannot be read is kept as an empty one, so it is not
    // requested again until it is reopened or the tree is refreshed.
    updateDirectories(
      (current) => new Map(current).set(directoryPath, entries),
      directoryPath === ROOT ? { message: failure } : undefined,
    );
    if (failure && directoryPath !== ROOT && reportFailure) {
      onDirectoryError(failure);
    }
  }, [onDirectoryError, projectId, showHidden, updateDirectories]);

  useEffect(() => {
    const requests = requestsRef.current;
    return () => {
      requests.forEach((controller) => controller.abort());
      requests.clear();
    };
  }, [projectId]);

  // The first read, and every re-read: the root and what is open. What is
  // closed is forgotten, and read again when it is opened. An open folder may
  // be gone by now (deleted, renamed), which is no failure to report.
  useEffect(() => {
    let isActive = true;
    const { loaded, missing } = openDirectoriesRef.current;
    // Also drops what is still being read for a folder closed meanwhile, which
    // may have been asked for with the other hidden-files setting.
    requestsRef.current.forEach((controller) => controller.abort());
    requestsRef.current.clear();
    updateDirectories((current) => new Map(
      [...current].filter(([directoryPath]) => directoryPath === ROOT || loaded.includes(directoryPath)),
    ));
    setRefreshing(true);
    void Promise.all(
      [ROOT, ...loaded, ...missing].map((directoryPath) => loadDirectory(directoryPath, false)),
    ).then(() => {
      if (isActive) {
        setRefreshing(false);
      }
    });
    return () => {
      isActive = false;
    };
  }, [loadDirectory, refreshKey, updateDirectories]);

  // A folder that comes into view open is read; one that is opened again shows
  // what it had while it is read anew, since agents change files all the time.
  const previouslyLoadedOpenRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const { loaded, missing } = openDirectories;
    const reopened = loaded.filter((directoryPath) => (
      !previouslyLoadedOpenRef.current.has(directoryPath) && !requestsRef.current.has(directoryPath)
    ));
    previouslyLoadedOpenRef.current = new Set([...loaded, ...missing]);
    [...missing.filter((directoryPath) => !requestsRef.current.has(directoryPath)), ...reopened]
      .forEach((directoryPath) => void loadDirectory(directoryPath, true));
  }, [loadDirectory, openDirectories]);

  return {
    files,
    loading: Boolean(projectId) && !directories.has(ROOT),
    refreshing,
    error: isCurrentProject ? loadedProject.error : null,
  };
}
