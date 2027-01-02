import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';

import express from 'express';

import { createFileTreeBrowseRouter } from '@/modules/file-tree/file-tree-browse.routes.js';
import { createFileTreeBrowseService } from '@/modules/file-tree/file-tree-browse.service.js';
import type { FileTreeBrowseServices, FileTreeFileSystem, FileTreeStats } from '@/shared/types.js';
import { AppError } from '@/shared/utils.js';

const PROJECT_ROOT = path.resolve('browse-test-project');
const SHARE_ROOT = '\\\\host\\share\\project';
const HOME_DIRECTORY = path.resolve('browse-test-home');
const IS_WINDOWS = process.platform === 'win32';
/** Each way to write a share, a pipe or a device that Windows would go and ask for. */
const NETWORK_PATHS = [
  '\\\\host\\share\\a.md',
  '//host/share/a.md',
  '/\\host/share/a.md',
  '\\/host/share/a.md',
  '\\\\?\\UNC\\host\\share\\a.md',
  '\\\\.\\pipe\\x',
  '\\\\?\\C:\\a.md',
];

/** A folder is an object of its entries, a file is its text. */
type FakeFolder = { [name: string]: FakeFolder | string };

function createStats(directory: boolean): FileTreeStats {
  return {
    size: directory ? 0 : 24,
    mtime: new Date('2026-01-02T03:04:05.000Z'),
    mode: 0o644,
    isDirectory: () => directory,
    isFile: () => !directory,
    isSymbolicLink: () => false,
  };
}

function createFixture(root: FakeFolder, options: {
  maximumIndexedEntries?: number;
  indexWaitMs?: number;
  walkAbandonedMs?: number;
  realpath?: (candidatePath: string) => string;
  beforeRead?: (directoryPath: string) => Promise<void>;
  /** Files and folders outside the project, by absolute path. */
  outside?: Record<string, FakeFolder | string>;
  isProjectMissing?: boolean;
  projectRoot?: string;
} = {}) {
  const readDirectories: string[] = [];
  /** Every path the service looked at. */
  const touchedPaths: string[] = [];
  const find = (candidatePath: string): FakeFolder | string => {
    touchedPaths.push(candidatePath);
    const outsideEntry = options.outside?.[candidatePath];
    if (outsideEntry !== undefined) {
      return outsideEntry;
    }
    if (options.isProjectMissing) {
      throw Object.assign(new Error(`Missing ${candidatePath}`), { code: 'ENOENT' });
    }
    let current: FakeFolder | string = root;
    for (const segment of path.relative(PROJECT_ROOT, candidatePath).split(path.sep).filter(Boolean)) {
      const next: FakeFolder | string | undefined = typeof current === 'string' ? undefined : current[segment];
      if (next === undefined) {
        throw Object.assign(new Error(`Missing ${candidatePath}`), { code: 'ENOENT' });
      }
      current = next;
    }
    return current;
  };
  const unexpectedOperation = async (): Promise<never> => {
    throw new Error('Unexpected filesystem write');
  };
  const fileSystem: FileTreeFileSystem = {
    access: async (candidatePath) => { find(candidatePath); },
    stat: async (candidatePath) => createStats(typeof find(candidatePath) !== 'string'),
    lstat: async (candidatePath) => createStats(typeof find(candidatePath) !== 'string'),
    openDirectory: async function* openDirectory(directoryPath) {
      await options.beforeRead?.(directoryPath);
      readDirectories.push(directoryPath);
      const folder = find(directoryPath);
      if (typeof folder === 'string') {
        throw Object.assign(new Error('Not a directory'), { code: 'ENOTDIR' });
      }
      for (const [name, value] of Object.entries(folder)) {
        yield { name, isDirectory: () => typeof value !== 'string' };
      }
    },
    realpath: async (candidatePath) => options.realpath?.(candidatePath) ?? candidatePath,
    readTextFile: async (filePath) => {
      const content = find(filePath);
      assert.equal(typeof content, 'string');
      return content as string;
    },
    writeTextFile: unexpectedOperation,
    makeDirectory: unexpectedOperation,
    rename: unexpectedOperation,
    removeDirectory: unexpectedOperation,
    unlink: unexpectedOperation,
    copyFile: unexpectedOperation,
    createReadStream: () => Readable.from([]),
  };

  return {
    readDirectories,
    touchedPaths,
    service: createFileTreeBrowseService({
      fileSystem,
      homeDirectory: HOME_DIRECTORY,
      projects: { getProjectPathById: (projectId) => (projectId === 'project-1' ? options.projectRoot ?? PROJECT_ROOT : null) },
      logger: { error: () => undefined },
      maximumIndexedEntries: options.maximumIndexedEntries,
      indexWaitMs: options.indexWaitMs,
      walkAbandonedMs: options.walkAbandonedMs,
    }),
  };
}

function createManyFiles(count: number, prefix = 'file'): FakeFolder {
  return Object.fromEntries(Array.from({ length: count }, (_, index) => [`${prefix}-${index}.txt`, '']));
}

const relativePaths = (entries: Array<{ path: string }>): string[] => (
  entries.map((entry) => path.relative(PROJECT_ROOT, entry.path).split(path.sep).join('/'))
);

const list = (service: FileTreeBrowseServices, directoryPath: string | null = null, showHidden = false) => (
  service.listDirectory({ projectId: 'project-1', directoryPath, showHidden })
);

const search = (service: FileTreeBrowseServices, query: string, match: 'name' | 'path' = 'name', limit = 50) => (
  service.searchFiles({ projectId: 'project-1', query, match, limit })
);

const resolveReference = (service: FileTreeBrowseServices, reference: string) => (
  service.resolveFileReference({ projectId: 'project-1', reference })
);

const hasCode = (code: string) => (error: unknown) => error instanceof AppError && error.code === code;

test('listDirectory reads only the requested folder, folders first, without children', async () => {
  const { service, readDirectories } = createFixture({ 'b.txt': '', src: { 'index.ts': '' }, 'a.txt': '', docs: {} });

  const { entries } = await list(service);

  assert.deepEqual(relativePaths(entries), ['docs', 'src', 'a.txt', 'b.txt']);
  assert.ok(entries.every((entry) => entry.children === undefined));
  assert.equal(entries[2].size, 24);
  assert.equal(entries[2].permissionsRwx, 'rw-r--r--');
  assert.deepEqual(readDirectories, [PROJECT_ROOT]);
});

test('listDirectory returns a folder with more entries than the old tree limit in full', async () => {
  const { service } = createFixture({ logs: createManyFiles(12_000) });

  const { entries } = await list(service, path.join(PROJECT_ROOT, 'logs'));

  assert.equal(entries.length, 12_000);
});

test('listDirectory hides the ignored entries of a nested folder unless asked to show them', async () => {
  const project: FakeFolder = {
    '.gitignore': 'src/generated/\n*.log\n',
    '.git': { HEAD: '' },
    node_modules: { react: {} },
    dist: { 'index.js': '' },
    src: { generated: { 'api.ts': '' }, 'debug.log': '', 'index.ts': '' },
  };
  const { service } = createFixture(project);

  assert.deepEqual(relativePaths((await list(service)).entries), ['dist', 'src', '.gitignore']);
  assert.deepEqual(relativePaths((await list(service, 'src')).entries), ['src/index.ts']);
  assert.deepEqual(
    relativePaths((await list(service, null, true)).entries),
    ['.git', 'dist', 'node_modules', 'src', '.gitignore'],
  );
  assert.deepEqual(
    relativePaths((await list(service, 'src', true)).entries),
    ['src/generated', 'src/debug.log', 'src/index.ts'],
  );
});

test('listDirectory refuses folders outside the project, also through a link', async () => {
  const outside = path.resolve('somewhere-else');
  const { service, readDirectories } = createFixture({ link: { 'secret.txt': '' } }, {
    realpath: (candidatePath) => (candidatePath.endsWith('link') ? outside : candidatePath),
  });

  await assert.rejects(list(service, path.resolve(PROJECT_ROOT, '..')), hasCode('PATH_OUTSIDE_PROJECT'));
  await assert.rejects(list(service, `${PROJECT_ROOT}-other`), hasCode('PATH_OUTSIDE_PROJECT'));
  await assert.rejects(list(service, 'link'), hasCode('PATH_OUTSIDE_PROJECT'));
  assert.deepEqual(readDirectories, []);
});

test('listDirectory reports a missing folder and an unknown project', async () => {
  const { service } = createFixture({ 'a.txt': '' });

  await assert.rejects(list(service, 'gone'), hasCode('DIRECTORY_NOT_FOUND'));
  await assert.rejects(list(service, 'a.txt'), hasCode('NOT_A_DIRECTORY'));
  await assert.rejects(
    service.listDirectory({ projectId: 'other', directoryPath: null, showHidden: false }),
    hasCode('PROJECT_NOT_FOUND'),
  );
});

test('searchFiles covers a project larger than the old limit and deeper than ten levels', async () => {
  let deep: FakeFolder = { 'needle.ts': '' };
  for (let level = 0; level < 14; level += 1) {
    deep = { [`level-${level}`]: deep };
  }
  const { service } = createFixture({ bulk: createManyFiles(12_000), ...deep });

  const result = await search(service, 'NEEDLE');

  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].name, 'needle.ts');
  assert.equal(result.coverage, 'complete');
  assert.equal(result.hasMore, false);
});

test('searchFiles by name matches folders; by path matches only files, name hits first', async () => {
  const { service } = createFixture({
    'chat.md': '',
    chat: { 'index.ts': '', tests: { 'chat.test.ts': '' } },
    node_modules: { chat: { 'chat.js': '' } },
  });

  assert.deepEqual(
    relativePaths((await search(service, 'chat')).entries),
    ['chat', 'chat.md', 'chat/tests/chat.test.ts'],
  );
  assert.deepEqual(
    relativePaths((await search(service, 'chat', 'path')).entries),
    ['chat.md', 'chat/tests/chat.test.ts', 'chat/index.ts'],
  );
  assert.deepEqual(relativePaths((await search(service, 'chat\\ind', 'path')).entries), ['chat/index.ts']);
  const byWords = await search(service, 'test chat', 'path');
  assert.deepEqual(byWords.entries.map((entry) => entry.relativePath), ['chat/tests/chat.test.ts']);
});

test('searchFiles says when it returned only part of the matches or of the project', async () => {
  const { service } = createFixture(createManyFiles(30));
  const limited = await search(service, 'file', 'name', 10);
  assert.equal(limited.entries.length, 10);
  assert.equal(limited.hasMore, true);
  assert.equal(limited.coverage, 'complete');

  const small = createFixture(createManyFiles(30), { maximumIndexedEntries: 20 });
  const capped = await search(small.service, 'file');
  assert.equal(capped.entries.length, 20);
  assert.equal(capped.coverage, 'capped');
});

test('searchFiles answers from the part already walked while a slow walk goes on', async () => {
  let releaseSlowFolder = (): void => undefined;
  const slowFolder = new Promise<void>((resolve) => { releaseSlowFolder = resolve; });
  const { service } = createFixture({ 'match-top.ts': '', slow: { 'match-deep.ts': '' } }, {
    indexWaitMs: 20,
    beforeRead: (directoryPath) => (directoryPath.endsWith('slow') ? slowFolder : Promise.resolve()),
  });

  const partial = await search(service, 'match');
  assert.deepEqual(relativePaths(partial.entries), ['match-top.ts']);
  assert.equal(partial.coverage, 'indexing');

  releaseSlowFolder();
  const complete = await search(service, 'match');
  assert.deepEqual(relativePaths(complete.entries), ['match-top.ts', 'slow/match-deep.ts']);
  assert.equal(complete.coverage, 'complete');
});

test('a refresh during a walk is not lost: the project is walked again after it', async () => {
  const project: FakeFolder = { 'match-a.ts': '', slow: {} };
  let releaseSlowFolder = (): void => undefined;
  const slowFolder = new Promise<void>((resolve) => { releaseSlowFolder = resolve; });
  const { service } = createFixture(project, {
    indexWaitMs: 20,
    beforeRead: (directoryPath) => (directoryPath.endsWith('slow') ? slowFolder : Promise.resolve()),
  });
  assert.equal((await search(service, 'match')).coverage, 'indexing');

  // The walk has passed the root already when this file appears there.
  project['match-b.ts'] = '';
  const refreshed = service.searchFiles({
    projectId: 'project-1', query: 'match', match: 'name', limit: 50, refresh: true,
  });
  releaseSlowFolder();
  assert.deepEqual(relativePaths((await refreshed).entries), ['match-a.ts', 'match-b.ts']);
});

test('a walk nobody waits for any more is given up, and starts over when asked again', async () => {
  let isSlow = true;
  const { service, readDirectories } = createFixture({ a: { b: { c: { 'deep.ts': '' } } } }, {
    indexWaitMs: 5,
    walkAbandonedMs: 40,
    beforeRead: () => new Promise((resolve) => { setTimeout(resolve, isSlow ? 30 : 0); }),
  });
  assert.equal((await search(service, 'deep')).coverage, 'indexing');
  await new Promise((resolve) => { setTimeout(resolve, 200); });
  assert.ok(!readDirectories.some((directory) => directory.endsWith('c')), 'the rest of the project was not read');

  isSlow = false;
  let result = await search(service, 'deep');
  while (result.coverage === 'indexing') {
    result = await search(service, 'deep');
  }
  assert.deepEqual(relativePaths(result.entries), ['a/b/c/deep.ts']);
  assert.equal(result.coverage, 'complete');
});

test('searches close together share one walk', async () => {
  const { service, readDirectories } = createFixture({ src: { 'index.ts': '' } });

  await Promise.all([search(service, 'i'), search(service, 'in')]);
  await search(service, 'ind');

  assert.equal(readDirectories.filter((directory) => directory === PROJECT_ROOT).length, 1);
});

test('searchFiles drops deleted files at once and finds new ones after a refresh', async () => {
  const project: FakeFolder = { 'match-old.ts': '', 'match-kept.ts': '' };
  const { service } = createFixture(project);
  await search(service, 'match');

  delete project['match-old.ts'];
  project['match-new.ts'] = '';
  const cached = await search(service, 'match');
  assert.deepEqual(relativePaths(cached.entries), ['match-kept.ts']);

  const refreshed = await service.searchFiles({
    projectId: 'project-1', query: 'match', match: 'name', limit: 50, refresh: true,
  });
  assert.deepEqual(relativePaths(refreshed.entries), ['match-kept.ts', 'match-new.ts']);
});

test('resolveFileReference finds exact, partial and bare references', async () => {
  const { service, readDirectories } = createFixture({
    'foo.ts': '',
    src: { 'foo.ts': '', utils: { 'bar.ts': '' } },
  });
  const resolve = async (reference: string) => {
    const { path: found } = await service.resolveFileReference({ projectId: 'project-1', reference });
    return found && path.relative(PROJECT_ROOT, found).split(path.sep).join('/');
  };

  assert.equal(await resolve('src/foo.ts'), 'src/foo.ts');
  assert.equal(await resolve('./foo.ts'), 'foo.ts');
  assert.deepEqual(readDirectories, [], 'a path from the project root needs no walk');
  assert.equal(await resolve('utils/bar.ts'), 'src/utils/bar.ts');
  assert.equal(await resolve('bar.ts'), 'src/utils/bar.ts');
  assert.equal(await resolve('../elsewhere/bar.ts'), 'src/utils/bar.ts');
  assert.equal(await resolve('missing.ts'), null);
});

test('resolveFileReference waits for the whole project before it settles for the same name', async () => {
  const { service } = createFixture({
    'foo.ts': '',
    a: { 'foo.ts': '' },
    lib: { deep: { utils: { 'foo.ts': '' } } },
  }, {
    indexWaitMs: 5,
    beforeRead: () => new Promise((resolve) => { setTimeout(resolve, 15); }),
  });
  const resolve = async (reference: string) => (
    (await service.resolveFileReference({ projectId: 'project-1', reference })).path
  );

  assert.equal(await resolve('utils/foo.ts'), path.join(PROJECT_ROOT, 'lib/deep/utils/foo.ts'));
  assert.equal(await resolve('nowhere/foo.ts'), path.join(PROJECT_ROOT, 'foo.ts'));
});

test('resolveFileReference never settles for a deleted file or for a partial project', async () => {
  const project: FakeFolder = { old: { utils: { 'foo.ts': '' } }, new: { utils: {} } };
  const { service } = createFixture(project);
  const resolve = async (from: FileTreeBrowseServices, reference: string) => (
    (await from.resolveFileReference({ projectId: 'project-1', reference })).path
  );
  assert.equal(await resolve(service, 'utils/foo.ts'), path.join(PROJECT_ROOT, 'old/utils/foo.ts'));
  delete ((project.old as FakeFolder).utils as FakeFolder)['foo.ts'];
  assert.equal(await resolve(service, 'utils/foo.ts'), null);

  const capped = createFixture({ 'foo.ts': '', z: { utils: { 'foo.ts': '' } } }, { maximumIndexedEntries: 2 });
  assert.equal(await resolve(capped.service, 'utils/foo.ts'), null);
});

test('resolveFileReference takes an absolute path as it is, never a file that only has its name', async () => {
  const reportPath = path.resolve('elsewhere', 'report.md');
  const { service, readDirectories } = createFixture({ 'report.md': '', 'gone.md': '' }, {
    outside: { [reportPath]: '', [path.dirname(reportPath)]: {} },
  });

  assert.deepEqual(await resolveReference(service, reportPath), { path: reportPath, type: 'file' });
  assert.deepEqual(await resolveReference(service, ` ${reportPath.replaceAll(path.sep, '/')} `), {
    path: reportPath, type: 'file',
  });
  assert.deepEqual(await resolveReference(service, `${path.dirname(reportPath)}/`), {
    path: path.dirname(reportPath), type: 'directory',
  });
  assert.deepEqual(await resolveReference(service, path.resolve('elsewhere', 'gone.md')), { path: null, type: null });
  assert.deepEqual(await resolveReference(service, 'Q:/nowhere/gone.md'), { path: null, type: null });
  assert.deepEqual(readDirectories, []);
});

test('resolveFileReference opens an absolute path after the project folder is gone', async () => {
  const reportPath = path.resolve('elsewhere', 'report.md');
  const { service } = createFixture({}, { outside: { [reportPath]: '' }, isProjectMissing: true });

  assert.deepEqual(await resolveReference(service, reportPath), { path: reportPath, type: 'file' });
  await assert.rejects(resolveReference(service, 'report.md'), hasCode('PROJECT_PATH_NOT_FOUND'));
});

test('resolveFileReference reads ~ as the home directory', async () => {
  const notesPath = path.join(HOME_DIRECTORY, '.claude', 'CLAUDE.md');
  const { service } = createFixture({ 'CLAUDE.md': '', '~': {} }, {
    outside: { [notesPath]: '', [HOME_DIRECTORY]: {} },
  });

  assert.deepEqual(await resolveReference(service, '~/.claude/CLAUDE.md'), { path: notesPath, type: 'file' });
  assert.deepEqual(await resolveReference(service, '~'), { path: HOME_DIRECTORY, type: 'directory' });
  assert.deepEqual(await resolveReference(service, '~/.codex/CLAUDE.md'), { path: null, type: null });
});

test('resolveFileReference reads a leading slash as the project root on Windows', { skip: !IS_WINDOWS }, async () => {
  const { service } = createFixture({ 'bar.ts': '', src: { 'foo.ts': '' } });

  assert.deepEqual(await resolveReference(service, '/src/foo.ts'), {
    path: path.join(PROJECT_ROOT, 'src', 'foo.ts'), type: 'file',
  });
  assert.deepEqual(await resolveReference(service, '/src/bar.ts'), { path: null, type: null });
});

test('resolveFileReference finds folders, and files next to the project', async () => {
  const siblingPath = path.resolve(PROJECT_ROOT, '..', 'shots', 'a.png');
  const { service } = createFixture({ docs: { agents: {} }, 'a.png': '' }, { outside: { [siblingPath]: '' } });

  assert.deepEqual(await resolveReference(service, 'docs/agents/'), {
    path: path.join(PROJECT_ROOT, 'docs', 'agents'), type: 'directory',
  });
  assert.deepEqual(await resolveReference(service, 'docs'), { path: path.join(PROJECT_ROOT, 'docs'), type: 'directory' });
  assert.deepEqual(await resolveReference(service, '../shots/a.png'), { path: siblingPath, type: 'file' });
  assert.deepEqual(await resolveReference(service, '../gone/a.png'), {
    path: path.join(PROJECT_ROOT, 'a.png'), type: 'file',
  });
});

test('resolveFileReference refuses a network path without looking at it', async () => {
  const { service, touchedPaths } = createFixture({ 'a.md': '' });

  for (const reference of NETWORK_PATHS) {
    await assert.rejects(resolveReference(service, reference), hasCode('NETWORK_PATH_NOT_ALLOWED'), reference);
  }
  assert.deepEqual(touchedPaths, []);
});

test('resolveFileReference finds the root of a project that is on a share', { skip: !IS_WINDOWS }, async () => {
  const { service } = createFixture({}, { projectRoot: SHARE_ROOT, outside: { [SHARE_ROOT]: {} } });

  for (const reference of ['.', SHARE_ROOT, 'src/..']) {
    assert.deepEqual(await resolveReference(service, reference), { path: SHARE_ROOT, type: 'directory' }, reference);
  }
  await assert.rejects(resolveReference(service, '../other'), hasCode('NETWORK_PATH_NOT_ALLOWED'));
});

test('browse routes parse the query and map service errors', async () => {
  const calls: unknown[] = [];
  const app = express();
  app.use('/api/file-tree', createFileTreeBrowseRouter({
    listDirectory: async (input) => {
      calls.push(input);
      throw new AppError('Folder not found', { statusCode: 404, code: 'DIRECTORY_NOT_FOUND' });
    },
    searchFiles: async (input) => {
      calls.push(input);
      return { entries: [], hasMore: false, coverage: 'complete' };
    },
    resolveFileReference: async (input) => {
      calls.push(input);
      return { path: null, type: null };
    },
  }, {
    readFileManagerStatus: () => ({ available: false }),
    revealInFileManager: async () => ({ success: true, opened: false }),
  }, { error: () => undefined }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/file-tree/projects/project-1`;
    const missing = await fetch(`${base}/directory?path=src&showHidden=true`);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: 'Folder not found' });
    assert.equal((await fetch(`${base}/search?query=a%20b&match=path&limit=9999&refresh=true`)).status, 200);
    assert.equal((await fetch(`${base}/search`)).status, 200);
    assert.equal((await fetch(`${base}/resolve?reference=foo.ts`)).status, 200);
    assert.equal((await fetch(`${base}/resolve`)).status, 400);
  } finally {
    server.close();
  }

  assert.deepEqual(calls, [
    { projectId: 'project-1', directoryPath: 'src', showHidden: true },
    { projectId: 'project-1', query: 'a b', match: 'path', limit: 500, refresh: true },
    { projectId: 'project-1', query: '', match: 'name', limit: 50, refresh: false },
    { projectId: 'project-1', reference: 'foo.ts' },
  ]);
});
