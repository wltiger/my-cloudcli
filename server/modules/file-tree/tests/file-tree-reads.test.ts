import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';

import { createFileTreeService } from '@/modules/file-tree/file-tree.service.js';
import type { FileTreeFileSystem, FileTreeServices } from '@/shared/types.js';
import { AppError } from '@/shared/utils.js';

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

const hasCode = (code: string, statusCode: number) => (error: unknown) => (
  error instanceof AppError && error.code === code && error.statusCode === statusCode
);

/** The real filesystem, with every path it is asked for in `touchedPaths`. */
function createService(projectRoot: string, overrides: Partial<FileTreeFileSystem> = {}) {
  const touchedPaths: string[] = [];
  const touch = <Result>(operation: (targetPath: string) => Result) => (targetPath: string): Result => {
    touchedPaths.push(targetPath);
    return operation(targetPath);
  };
  const fileSystem: FileTreeFileSystem = {
    access: touch((targetPath) => fsPromises.access(targetPath)),
    stat: touch((targetPath) => fsPromises.stat(targetPath)),
    lstat: touch((targetPath) => fsPromises.lstat(targetPath)),
    openDirectory: async function* openDirectory(targetPath) {
      yield* await fsPromises.opendir(targetPath);
    },
    realpath: touch((targetPath) => fsPromises.realpath(targetPath)),
    readTextFile: touch((targetPath) => fsPromises.readFile(targetPath, 'utf8')),
    writeTextFile: (targetPath, content) => fsPromises.writeFile(targetPath, content, 'utf8'),
    makeDirectory: async (targetPath, recursive) => { await fsPromises.mkdir(targetPath, { recursive }); },
    rename: (oldPath, newPath) => fsPromises.rename(oldPath, newPath),
    removeDirectory: (targetPath) => fsPromises.rm(targetPath, { recursive: true }),
    unlink: (targetPath) => fsPromises.unlink(targetPath),
    copyFile: (sourcePath, destinationPath) => fsPromises.copyFile(sourcePath, destinationPath),
    createReadStream: touch((targetPath) => createReadStream(targetPath)),
    ...overrides,
  };
  const service: FileTreeServices = createFileTreeService({
    fileSystem,
    projects: { getProjectPathById: () => projectRoot },
    workspace: {
      rootPath: projectRoot,
      validatePath: async () => ({ valid: false, error: 'not used' }),
      resolveReadOnlyRootPath: async () => null,
    },
    resolveMimeType: () => 'text/plain',
    fileSystemConcurrency: 4,
    logger: { error: () => undefined },
  });
  return { service, touchedPaths };
}

async function withDirectories(run: (projectRoot: string, outsideDirectory: string) => Promise<void>): Promise<void> {
  const base = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'file-tree-reads-'));
  try {
    const projectRoot = path.join(base, 'project');
    const outsideDirectory = path.join(base, 'outside');
    await fsPromises.mkdir(projectRoot);
    await fsPromises.mkdir(outsideDirectory);
    await run(projectRoot, outsideDirectory);
  } finally {
    await fsPromises.rm(base, { recursive: true, force: true });
  }
}

test('any file on this machine can be read, by an absolute path or one that leaves the project', async () => {
  await withDirectories(async (projectRoot, outsideDirectory) => {
    const notesPath = path.join(outsideDirectory, 'notes.md');
    await fsPromises.writeFile(notesPath, 'notes', 'utf8');
    const { service } = createService(projectRoot);

    for (const filePath of [notesPath, '../outside/notes.md']) {
      assert.deepEqual(await service.readTextFile('project-1', filePath), { content: 'notes', path: notesPath });
      const { stream } = await service.openFile('project-1', filePath);
      assert.equal(Buffer.concat(await Readable.from(stream).toArray()).toString(), 'notes');
    }
  });
});

test('a file outside the project can be read but not saved, deleted or renamed', async () => {
  await withDirectories(async (projectRoot, outsideDirectory) => {
    const notesPath = path.join(outsideDirectory, 'notes.md');
    await fsPromises.writeFile(notesPath, 'notes', 'utf8');
    const { service } = createService(projectRoot);

    for (const filePath of [notesPath, '../outside/notes.md']) {
      const isRefused = hasCode('PATH_OUTSIDE_PROJECT', 403);
      await assert.rejects(service.saveTextFile('project-1', filePath, 'changed'), isRefused);
      await assert.rejects(service.deleteEntry({ projectId: 'project-1', targetPath: filePath }), isRefused);
      await assert.rejects(
        service.renameEntry({ projectId: 'project-1', oldPath: filePath, newName: 'other.md' }),
        isRefused,
      );
    }
    assert.deepEqual(await fsPromises.readdir(outsideDirectory), ['notes.md']);
    assert.equal(await fsPromises.readFile(notesPath, 'utf8'), 'notes');
  });
});

test('a missing file, a folder and a device each say what is wrong', async () => {
  await withDirectories(async (projectRoot, outsideDirectory) => {
    const { service } = createService(projectRoot);
    await assert.rejects(service.readTextFile('project-1', 'gone.md'), hasCode('ENOENT', 404));
    await assert.rejects(service.openFile('project-1', 'gone.md'), hasCode('FILE_NOT_FOUND', 404));
    await assert.rejects(service.readTextFile('project-1', outsideDirectory), hasCode('EISDIR', 400));
    await assert.rejects(service.openFile('project-1', outsideDirectory), hasCode('EISDIR', 400));

    // A read of one of these never ends, and the chat loads images by itself.
    const device = createService(projectRoot, {
      stat: async (targetPath) => ({
        ...await fsPromises.stat(outsideDirectory),
        isDirectory: () => false,
        isFile: () => false,
        isSymbolicLink: () => false,
        size: targetPath.length,
      }),
      readTextFile: async () => assert.fail('the device was read'),
      createReadStream: () => assert.fail('the device was opened'),
    });
    await assert.rejects(device.service.readTextFile('project-1', 'zero'), hasCode('NOT_A_REGULAR_FILE', 400));
    await assert.rejects(device.service.openFile('project-1', 'zero'), hasCode('NOT_A_REGULAR_FILE', 400));
  });
});

test('a network path is refused before the filesystem is asked about it', async () => {
  const { service, touchedPaths } = createService(path.resolve('file-tree-reads-project'));

  for (const networkPath of NETWORK_PATHS) {
    const isRefused = hasCode('NETWORK_PATH_NOT_ALLOWED', 403);
    await assert.rejects(service.readTextFile('project-1', networkPath), isRefused, networkPath);
    await assert.rejects(service.openFile('project-1', networkPath), isRefused, networkPath);
  }
  assert.deepEqual(touchedPaths, []);
});

test('a project that is itself on a network path can be read', { skip: !IS_WINDOWS }, async () => {
  const projectRoot = '\\\\wsl$\\ubuntu\\home\\me\\project';
  const stats = await fsPromises.stat(process.execPath);
  const { service } = createService(projectRoot, {
    stat: async () => stats,
    readTextFile: async (targetPath) => targetPath,
  });
  const filePath = `${projectRoot}\\src\\a.ts`;

  assert.equal((await service.readTextFile('project-1', 'src/a.ts')).path, filePath);
  assert.equal((await service.readTextFile('project-1', filePath)).path, filePath);
  assert.equal((await service.readTextFile('project-1', filePath.replaceAll('\\', '/'))).path, filePath);
  await assert.rejects(
    service.readTextFile('project-1', '../other/a.ts'),
    hasCode('NETWORK_PATH_NOT_ALLOWED', 403),
  );
});

test('a path without a drive starts at the project root', { skip: !IS_WINDOWS }, async () => {
  await withDirectories(async (projectRoot) => {
    await fsPromises.writeFile(path.join(projectRoot, 'logo.svg'), '<svg/>', 'utf8');
    const { service } = createService(projectRoot);
    assert.equal((await service.readTextFile('project-1', '/logo.svg')).path, path.join(projectRoot, 'logo.svg'));
  });
});

test('a path in other letter case than the project root can be saved', { skip: !IS_WINDOWS }, async () => {
  await withDirectories(async (projectRoot) => {
    const notesPath = path.join(projectRoot, 'Notes.md');
    await fsPromises.writeFile(notesPath, 'notes', 'utf8');
    // The project list keeps Windows paths in lower case.
    const { service } = createService(projectRoot.toLowerCase());

    await service.saveTextFile('project-1', notesPath, 'changed');
    assert.equal(await fsPromises.readFile(notesPath, 'utf8'), 'changed');
  });
});

test('a project that is a whole drive can be saved to', async () => {
  const projectRoot = path.parse(process.cwd()).root;
  const savedPaths: string[] = [];
  const { service } = createService(projectRoot, {
    writeTextFile: async (targetPath) => { savedPaths.push(targetPath); },
  });

  await service.saveTextFile('project-1', path.join(projectRoot, 'notes', 'a.md'), 'text');
  assert.deepEqual(savedPaths, [path.join(projectRoot, 'notes', 'a.md')]);
});
