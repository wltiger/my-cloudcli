import path from 'node:path';

import {
  createFileTreeError,
  createGitignoreEntryFilter,
  includeEntryByFallbackDirectoryNames,
  permissionBitsToRwx,
  readErrorCode,
  resolveReadablePath,
  type FileTreeEntryFilter,
} from '@/modules/file-tree/file-tree.service.js';
import type {
  FileTreeBrowseServices,
  FileTreeNode,
  FileTreeSearchCoverage,
  FileTreeServiceDependencies,
} from '@/shared/types.js';
import { FORBIDDEN_WORKSPACE_PATHS, isInsideDirectory, normalizeProjectPath } from '@/shared/utils.js';

// The search index holds one short record per entry, so these bound the memory
// and the disk work a very broad project (a home directory) can cost.
const MAXIMUM_INDEXED_ENTRIES = 200_000;
const MAXIMUM_INDEXING_MS = 60_000;
/** A walk nobody has asked about for this long is given up; a waiting client asks every second. */
const WALK_ABANDONED_MS = 10_000;
/** How long an unused index stays in memory, and how many projects' indexes do. */
const INDEX_KEPT_MS = 30 * 60_000;
const MAXIMUM_KEPT_INDEXES = 4;
/** An index is reused for this long, or for longer when it was slow to build. */
const MINIMUM_INDEX_FRESH_MS = 1_000;
const INDEX_FRESH_BUILD_TIMES = 5;
/** How long a request waits for a project's first walk before answering from what is known. */
const DEFAULT_INDEX_WAIT_MS = 2_000;
/** The same while the entries of an earlier walk can answer: long enough for a small project. */
const REBUILD_WAIT_MS = 150;

const DIRECTORY_READ_BATCH = 32;
const METADATA_READ_BATCH = 64;

type BrowseDependencies = Pick<FileTreeServiceDependencies, 'fileSystem' | 'projects' | 'logger'> & {
  /** What `~` stands for in a chat message. */
  homeDirectory: string;
  /** Overridden in tests. */
  maximumIndexedEntries?: number;
  indexWaitMs?: number;
  walkAbandonedMs?: number;
};

type IndexedEntry = {
  /** Relative to the project root, with forward slashes. */
  relativePath: string;
  type: FileTreeNode['type'];
};

type ProjectFileIndex = {
  entries: IndexedEntry[];
  coverage: FileTreeSearchCoverage;
  freshUntil: number;
};

type ProjectIndexSlot = {
  /** The last finished index. */
  finished: ProjectFileIndex | null;
  /** The walk under way; `isOutdated` once a refresh was asked for that it may already have passed. */
  building: { index: ProjectFileIndex; done: Promise<void>; isOutdated: boolean } | null;
  lastUsedAt: number;
  dropTimer: ReturnType<typeof setTimeout> | null;
};

const compareNames = new Intl.Collator().compare;
const toForwardSlashes = (value: string): string => value.replace(/\\/g, '/');
const baseName = (relativePath: string): string => relativePath.slice(relativePath.lastIndexOf('/') + 1);
const includeEveryEntry: FileTreeEntryFilter = () => true;

function isForbiddenSystemDirectory(directoryPath: string): boolean {
  const normalizedPath = normalizeProjectPath(directoryPath);
  return FORBIDDEN_WORKSPACE_PATHS.some(
    (forbiddenPath) => normalizeProjectPath(forbiddenPath) === normalizedPath,
  );
}

/**
 * Creates the on-demand project reads behind the Files tab, `@` mentions, the
 * command palette and in-chat file links. Used by the File Tree composition root.
 */
export function createFileTreeBrowseService(dependencies: BrowseDependencies): FileTreeBrowseServices {
  const { fileSystem, logger } = dependencies;
  const maximumIndexedEntries = dependencies.maximumIndexedEntries ?? MAXIMUM_INDEXED_ENTRIES;
  const indexWaitMs = dependencies.indexWaitMs ?? DEFAULT_INDEX_WAIT_MS;
  const walkAbandonedMs = dependencies.walkAbandonedMs ?? WALK_ABANDONED_MS;
  const indexSlots = new Map<string, ProjectIndexSlot>();

  async function readProjectRoot(projectId: string): Promise<string> {
    const projectRoot = await dependencies.projects.getProjectPathById(projectId);
    if (!projectRoot) {
      throw createFileTreeError('Project not found', 404, 'PROJECT_NOT_FOUND');
    }
    return projectRoot;
  }

  async function assertProjectRootExists(projectRoot: string): Promise<void> {
    try {
      await fileSystem.access(projectRoot);
    } catch {
      throw createFileTreeError(`Project path not found: ${projectRoot}`, 404, 'PROJECT_PATH_NOT_FOUND');
    }
  }

  async function resolveProjectRoot(projectId: string): Promise<string> {
    const projectRoot = await readProjectRoot(projectId);
    await assertProjectRootExists(projectRoot);
    return projectRoot;
  }

  /**
   * The one place a path is made out of what a chat message says. `isExact`
   * means it was written in full, so only that very path will do: a file that
   * merely has the same name is a different one.
   */
  function readReference(projectRoot: string, reference: string): { target: string; isExact: boolean } {
    if (/^~([\\/]|$)/.test(reference)) {
      return { target: path.join(dependencies.homeDirectory, reference.slice(1)), isExact: true };
    }
    if (/^[a-z]:[\\/]/i.test(reference)) {
      return { target: reference, isExact: true };
    }
    if (/^[\\/]/.test(reference) && path.isAbsolute(reference)) {
      // Windows paths start with a drive; `/src/a.ts` there means the project's.
      const isProjectPath = process.platform === 'win32' && !/^[\\/]{2}/.test(reference);
      return { target: isProjectPath ? path.join(projectRoot, reference) : reference, isExact: true };
    }
    return { target: toForwardSlashes(reference).replace(/^(\.\/)+/, ''), isExact: false };
  }

  /** The same rule `listProjectFiles` applies: the root `.gitignore`, else the usual build directories. */
  async function readEntryFilter(projectRoot: string): Promise<FileTreeEntryFilter> {
    try {
      return createGitignoreEntryFilter(
        projectRoot,
        await fileSystem.readTextFile(path.join(projectRoot, '.gitignore')),
      );
    } catch (error) {
      if (readErrorCode(error) !== 'ENOENT') {
        logger.error(`Error reading .gitignore in "${projectRoot}"`, error);
      }
      return includeEntryByFallbackDirectoryNames;
    }
  }

  async function readVisibleEntries(
    directoryPath: string,
    includeEntry: FileTreeEntryFilter,
    shouldStop: (entryCount: number) => boolean = () => false,
  ): Promise<Array<{ name: string; type: FileTreeNode['type'] }>> {
    const entries: Array<{ name: string; type: FileTreeNode['type'] }> = [];
    for await (const entry of fileSystem.openDirectory(directoryPath)) {
      if (shouldStop(entries.length)) {
        break;
      }
      const isDirectory = entry.isDirectory();
      if (!includeEntry(path.join(directoryPath, entry.name), isDirectory)) {
        continue;
      }
      entries.push({ name: entry.name, type: isDirectory ? 'directory' : 'file' });
    }
    return entries;
  }

  /** Metadata for one entry, or `null` when it was deleted since it was listed. */
  async function describeEntry(entryPath: string, type: FileTreeNode['type']): Promise<FileTreeNode | null> {
    const node: FileTreeNode = {
      name: path.basename(entryPath),
      path: entryPath,
      type,
      size: 0,
      modified: null,
      permissions: '000',
      permissionsRwx: '---------',
    };
    try {
      const stats = await fileSystem.lstat(entryPath);
      const permissionGroups = [(stats.mode >> 6) & 7, (stats.mode >> 3) & 7, stats.mode & 7];
      node.size = stats.size;
      node.modified = stats.mtime.toISOString();
      node.permissions = permissionGroups.join('');
      node.permissionsRwx = permissionGroups.map(permissionBitsToRwx).join('');
      if (stats.isSymbolicLink()) {
        node.isSymlink = true;
      }
    } catch (error) {
      if (readErrorCode(error) === 'ENOENT') {
        return null;
      }
      // Any other metadata failure should not hide an otherwise readable entry.
    }
    return node;
  }

  async function describeEntries(
    entries: Array<{ path: string; type: FileTreeNode['type'] }>,
  ): Promise<FileTreeNode[]> {
    const nodes: FileTreeNode[] = [];
    for (let start = 0; start < entries.length; start += METADATA_READ_BATCH) {
      const batch = entries.slice(start, start + METADATA_READ_BATCH);
      const described = await Promise.all(batch.map((entry) => describeEntry(entry.path, entry.type)));
      nodes.push(...described.filter((node) => node !== null));
    }
    return nodes;
  }

  /**
   * Walks the project breadth first into `index`, so what is known early on is
   * the part closest to the project root. Each folder's entries go in by name,
   * which keeps the order of equal matches the same on every machine.
   */
  async function walkProject(
    projectRoot: string,
    index: ProjectFileIndex,
    shouldStop: () => boolean,
  ): Promise<FileTreeSearchCoverage> {
    const includeEntry = await readEntryFilter(projectRoot);
    let level = [''];

    while (level.length > 0) {
      const nextLevel: string[] = [];
      for (let start = 0; start < level.length; start += DIRECTORY_READ_BATCH) {
        if (shouldStop()) {
          return 'capped';
        }
        const directories = level.slice(start, start + DIRECTORY_READ_BATCH);
        const listings = await Promise.all(directories.map(async (relativeDirectory) => {
          const directoryPath = path.join(projectRoot, relativeDirectory);
          try {
            const listing = await readVisibleEntries(
              directoryPath,
              includeEntry,
              // One more than the cap, so a single oversized folder still reads as capped.
              (entryCount) => entryCount > maximumIndexedEntries || shouldStop(),
            );
            return listing.sort((left, right) => compareNames(left.name, right.name));
          } catch (error) {
            // Folders come and go, or refuse access, while the walk runs.
            if (!['EACCES', 'EPERM', 'ENOENT'].includes(readErrorCode(error) ?? '')) {
              logger.error(`Error reading directory "${directoryPath}"`, error);
            }
            return [];
          }
        }));

        for (const [position, listing] of listings.entries()) {
          const parent = directories[position];
          for (const entry of listing) {
            if (index.entries.length >= maximumIndexedEntries) {
              return 'capped';
            }
            const relativePath = parent ? `${parent}/${entry.name}` : entry.name;
            index.entries.push({ relativePath, type: entry.type });
            if (entry.type === 'directory' && !isForbiddenSystemDirectory(path.join(projectRoot, relativePath))) {
              nextLevel.push(relativePath);
            }
          }
        }
      }
      level = nextLevel;
    }

    return shouldStop() ? 'capped' : 'complete';
  }

  function startIndexing(projectRoot: string, slot: ProjectIndexSlot): void {
    const index: ProjectFileIndex = { entries: [], coverage: 'indexing', freshUntil: 0 };
    const startedAt = Date.now();
    const isAbandoned = () => Date.now() - slot.lastUsedAt > walkAbandonedMs;
    const shouldStop = () => Date.now() - startedAt > MAXIMUM_INDEXING_MS || isAbandoned();

    const done = walkProject(projectRoot, index, shouldStop).then((coverage) => {
      const isOutdated = slot.building?.isOutdated;
      slot.building = null;
      if (coverage === 'capped' && isAbandoned()) {
        // Cut short because nobody waited, not because the project is too large.
        return;
      }
      const finishedAt = Date.now();
      index.coverage = coverage;
      index.freshUntil = isOutdated ? 0 : finishedAt
        + Math.max(MINIMUM_INDEX_FRESH_MS, (finishedAt - startedAt) * INDEX_FRESH_BUILD_TIMES);
      slot.finished = index;
    });
    slot.building = { index, done, isOutdated: false };
  }

  /** The project's slot, as the most recently used one; the least recently used ones over the limit go. */
  function touchIndexSlot(projectRoot: string): ProjectIndexSlot {
    const slot = indexSlots.get(projectRoot)
      ?? { finished: null, building: null, lastUsedAt: 0, dropTimer: null };
    slot.lastUsedAt = Date.now();
    if (slot.dropTimer) {
      clearTimeout(slot.dropTimer);
    }
    slot.dropTimer = setTimeout(() => indexSlots.delete(projectRoot), INDEX_KEPT_MS);
    slot.dropTimer.unref();

    indexSlots.delete(projectRoot);
    indexSlots.set(projectRoot, slot);
    for (const [otherRoot, otherSlot] of indexSlots) {
      if (indexSlots.size <= MAXIMUM_KEPT_INDEXES) {
        break;
      }
      clearTimeout(otherSlot.dropTimer ?? undefined);
      indexSlots.delete(otherRoot);
    }
    return slot;
  }

  /**
   * The project's entries, walked again when the last walk is no longer fresh or
   * `refresh` asks for it. A slow walk is not waited for: the previous entries
   * answer, or the part walked so far, with `indexing` as their coverage.
   */
  async function readProjectIndex(
    projectRoot: string,
    refresh = false,
  ): Promise<Pick<ProjectFileIndex, 'entries' | 'coverage'>> {
    const slot = touchIndexSlot(projectRoot);

    if (slot.building && refresh) {
      slot.building.isOutdated = true;
    }
    if (!slot.building && (refresh || !slot.finished || Date.now() >= slot.finished.freshUntil)) {
      startIndexing(projectRoot, slot);
    }

    const { building } = slot;
    if (building) {
      let waitTimer: ReturnType<typeof setTimeout> | undefined;
      const waited = new Promise<void>((resolve) => {
        waitTimer = setTimeout(resolve, slot.finished ? Math.min(REBUILD_WAIT_MS, indexWaitMs) : indexWaitMs);
      });
      await Promise.race([building.done, waited]);
      clearTimeout(waitTimer);
      if (slot.building || !slot.finished) {
        return { entries: (slot.finished ?? building.index).entries, coverage: 'indexing' };
      }
      if (building.isOutdated) {
        return readProjectIndex(projectRoot);
      }
    }
    return slot.finished as ProjectFileIndex;
  }

  return {
    async listDirectory({ projectId, directoryPath, showHidden }) {
      const projectRoot = await resolveProjectRoot(projectId);
      const targetPath = path.resolve(projectRoot, directoryPath ?? '');
      const isProjectRoot = targetPath === path.resolve(projectRoot);
      const assertInsideProject = (rootPath: string, candidatePath: string): void => {
        if (!isInsideDirectory(rootPath, candidatePath)) {
          throw createFileTreeError('Path must be under project root', 403, 'PATH_OUTSIDE_PROJECT');
        }
      };

      let entries: Awaited<ReturnType<typeof readVisibleEntries>>;
      try {
        if (!isProjectRoot) {
          assertInsideProject(projectRoot, targetPath);
          // Checked again on the real paths: a link inside the project must not
          // turn this into a way to list folders outside it.
          const [realRoot, realTarget] = await Promise.all([
            fileSystem.realpath(projectRoot),
            fileSystem.realpath(targetPath),
          ]);
          assertInsideProject(realRoot, realTarget);
        }
        entries = await readVisibleEntries(
          targetPath,
          showHidden ? includeEveryEntry : await readEntryFilter(projectRoot),
        );
      } catch (error) {
        switch (readErrorCode(error)) {
          case 'ENOENT':
            throw createFileTreeError('Folder not found', 404, 'DIRECTORY_NOT_FOUND');
          case 'ENOTDIR':
            throw createFileTreeError('Path is not a directory', 400, 'NOT_A_DIRECTORY');
          case 'EACCES':
          case 'EPERM':
            throw createFileTreeError('Permission denied', 403, 'DIRECTORY_NOT_ACCESSIBLE');
          default:
            throw error;
        }
      }

      entries.sort((left, right) => (
        left.type === right.type
          ? compareNames(left.name, right.name)
          : left.type === 'directory' ? -1 : 1
      ));
      return {
        entries: await describeEntries(entries.map((entry) => ({
          path: path.join(targetPath, entry.name),
          type: entry.type,
        }))),
      };
    },

    async searchFiles({ projectId, query, match, limit, refresh }) {
      const projectRoot = await resolveProjectRoot(projectId);
      const index = await readProjectIndex(projectRoot, refresh);
      const text = toForwardSlashes(query.trim()).toLowerCase();
      const words = match === 'path' ? text.split(/\s+/) : [text];

      // A hit in the name comes before one that is only in the folders above it.
      const nameMatches: IndexedEntry[] = [];
      const pathMatches: IndexedEntry[] = [];
      for (const entry of index.entries) {
        if (match === 'path' && entry.type === 'directory') {
          continue;
        }
        const relativePath = entry.relativePath.toLowerCase();
        const name = baseName(relativePath);
        if (words.every((word) => name.includes(word))) {
          nameMatches.push(entry);
        } else if (match === 'path' && words.every((word) => relativePath.includes(word))) {
          pathMatches.push(entry);
        }
      }

      const matches = nameMatches.concat(pathMatches);
      const entries = await describeEntries(matches.slice(0, limit).map((entry) => ({
        path: path.join(projectRoot, entry.relativePath),
        type: entry.type,
      })));
      return {
        entries: entries.map((entry) => ({
          ...entry,
          relativePath: toForwardSlashes(path.relative(projectRoot, entry.path)),
        })),
        hasMore: matches.length > limit,
        coverage: index.coverage,
      };
    },

    async resolveFileReference({ projectId, reference }) {
      const notFound = { path: null, type: null };
      const writtenReference = reference.trim();
      if (!writtenReference) {
        return notFound;
      }

      const projectRoot = await readProjectRoot(projectId);
      const { target, isExact } = readReference(projectRoot, writtenReference);
      const exactPath = resolveReadablePath(projectRoot, target);
      if (!isExact) {
        await assertProjectRootExists(projectRoot);
      }
      try {
        const type = (await fileSystem.stat(exactPath)).isDirectory() ? 'directory' : 'file';
        return { path: exactPath, type };
      } catch {
        // Not there: a partial path can still be the end of one in the project.
      }
      if (isExact) {
        return notFound;
      }

      /** The first match that still exists: the index can be older than the last move or delete. */
      const findFile = async (entries: IndexedEntry[], isMatch: (relativePath: string) => boolean) => {
        for (const entry of entries) {
          if (entry.type === 'file' && isMatch(entry.relativePath)) {
            const filePath = path.join(projectRoot, entry.relativePath);
            const exists = await fileSystem.access(filePath).then(() => true, () => false);
            if (exists) {
              return filePath;
            }
          }
        }
        return null;
      };
      let index = await readProjectIndex(projectRoot);
      let found = await findFile(index.entries, (relativePath) => relativePath.endsWith(`/${target}`));
      while (!found && index.coverage === 'indexing') {
        index = await readProjectIndex(projectRoot);
        found = await findFile(index.entries, (relativePath) => relativePath.endsWith(`/${target}`));
      }
      // Only the whole project can tell that no path fits better, so a file that
      // merely has the same name is taken last, and never from a partial index.
      if (!found && index.coverage === 'complete') {
        found = await findFile(index.entries, (relativePath) => baseName(relativePath) === baseName(target));
      }
      return found ? { path: found, type: 'file' } : notFound;
    },
  };
}
