import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';

import express from 'express';

import { createFileTreeBrowseRouter } from '@/modules/file-tree/file-tree-browse.routes.js';
import {
  createFileTreeRevealService,
  isLocalConnection,
  readFileManagerCommand,
} from '@/modules/file-tree/file-tree-reveal.service.js';
import type { FileTreeConnection, FileTreeFileManagerCommand } from '@/shared/types.js';
import { AppError } from '@/shared/utils.js';

const IS_WINDOWS = process.platform === 'win32';
const PROJECT_ROOT = path.resolve('reveal-test-project');
const MACHINE = { addresses: ['127.0.0.1', '::1', '192.168.1.20', 'fe80::1'], hostname: 'Work-PC', hasDesktop: true };
const LOCAL: FileTreeConnection = { remoteAddress: '127.0.0.1', headers: { host: 'localhost:3001' } };
const REMOTE: FileTreeConnection = { remoteAddress: '192.168.1.55', headers: { host: '192.168.1.20:3001' } };

const hasCode = (code: string, statusCode: number) => (error: unknown) => (
  error instanceof AppError && error.code === code && error.statusCode === statusCode
);

test('a browser on this machine is local, by any of its addresses and names', () => {
  for (const remoteAddress of ['127.0.0.1', '127.0.1.1', '::1', '::ffff:127.0.0.1', '192.168.1.20', '::ffff:192.168.1.20', 'fe80::1%eth0']) {
    assert.equal(isLocalConnection({ remoteAddress, headers: { host: 'localhost:3001' } }, MACHINE), true, remoteAddress);
  }
  for (const host of ['localhost', 'localhost:3001', 'LOCALHOST:3001', '127.0.0.1:3001', '[::1]:3001', '192.168.1.20:3001', 'work-pc:3001', 'work-pc']) {
    assert.equal(isLocalConnection({ remoteAddress: '127.0.0.1', headers: { host } }, MACHINE), true, host);
  }
});

test('another machine, a proxy and a foreign host name are not local', () => {
  for (const remoteAddress of ['192.168.1.55', '::ffff:192.168.1.55', '8.8.8.8', undefined, '']) {
    assert.equal(isLocalConnection({ remoteAddress, headers: { host: 'localhost:3001' } }, MACHINE), false, String(remoteAddress));
  }
  for (const header of ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip']) {
    assert.equal(
      isLocalConnection({ remoteAddress: '127.0.0.1', headers: { host: 'localhost:3001', [header]: '127.0.0.1' } }, MACHINE),
      false,
      header,
    );
  }
  for (const host of ['cloudcli.example.com', 'localhost.example.com', '192.168.1.55:3001', '', undefined]) {
    assert.equal(isLocalConnection({ remoteAddress: '127.0.0.1', headers: { host } }, MACHINE), false, String(host));
  }
});

test('each system gets its own command, and none of them runs the file', () => {
  const windowsFile = readFileManagerCommand('win32', 'D:\\My, Docs\\a b.md', 'file');
  assert.match(windowsFile.command, /^[A-Z]:\\.+\\explorer\.exe$/i);
  assert.deepEqual(windowsFile.args, ['/select,"D:\\My, Docs\\a b.md"']);
  assert.deepEqual(readFileManagerCommand('win32', 'D:\\My, Docs', 'directory').args, ['"D:\\My, Docs"']);
  assert.deepEqual(readFileManagerCommand('darwin', '/Users/me/a b.md', 'file'), {
    command: 'open', args: ['-R', '/Users/me/a b.md'],
  });
  // A folder can be an app there, which a plain `open` would start.
  assert.deepEqual(readFileManagerCommand('darwin', '/Applications/Notes.app', 'directory'), {
    command: 'open', args: ['-a', 'Finder', '/Applications/Notes.app'],
  });
  assert.deepEqual(readFileManagerCommand('linux', '/home/me/a b.md', 'file'), {
    command: 'xdg-open', args: ['/home/me'],
  });
  assert.deepEqual(readFileManagerCommand('linux', '/home/me', 'directory'), {
    command: 'xdg-open', args: ['/home/me'],
  });
});

function createFixture(options: { hasDesktop?: boolean; launchError?: Error } = {}) {
  const launched: FileTreeFileManagerCommand[] = [];
  const touchedPaths: string[] = [];
  const clock = { now: 1_000_000 };
  const entries: Record<string, 'file' | 'directory'> = {
    [path.join(PROJECT_ROOT, 'src', 'a.ts')]: 'file',
    [path.join(PROJECT_ROOT, 'src', 'b.ts')]: 'file',
    [path.join(PROJECT_ROOT, 'src')]: 'directory',
    [path.resolve(PROJECT_ROOT, '..', 'outside.md')]: 'file',
    // The same file, as Windows also finds it.
    [path.join(PROJECT_ROOT, 'SRC', 'A.ts')]: 'file',
  };
  const service = createFileTreeRevealService({
    fileSystem: {
      stat: async (targetPath) => {
        touchedPaths.push(targetPath);
        const type = entries[targetPath];
        if (!type) {
          throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        }
        return {
          size: 0, mtime: new Date(0), mode: 0o644,
          isDirectory: () => type === 'directory', isFile: () => type === 'file', isSymbolicLink: () => false,
        };
      },
    },
    projects: { getProjectPathById: (projectId) => (projectId === 'project-1' ? PROJECT_ROOT : null) },
    readMachine: () => ({ ...MACHINE, hasDesktop: options.hasDesktop ?? true }),
    platform: 'darwin',
    now: () => clock.now,
    launch: async (command) => {
      launched.push(command);
      if (options.launchError) {
        throw options.launchError;
      }
    },
  });
  const reveal = (targetPath: string, connection = LOCAL) => (
    service.revealInFileManager({ projectId: 'project-1', targetPath, connection })
  );
  return { service, reveal, launched, touchedPaths, clock, options };
}

test('the file manager is offered only to a browser on this machine, and only where there is a desktop', () => {
  assert.deepEqual(createFixture().service.readFileManagerStatus(LOCAL), { available: true });
  assert.deepEqual(createFixture().service.readFileManagerStatus(REMOTE), { available: false });
  assert.deepEqual(createFixture({ hasDesktop: false }).service.readFileManagerStatus(LOCAL), { available: false });
});

test('a file is shown in its folder, in the project and outside it', async () => {
  const { reveal, launched } = createFixture();
  assert.deepEqual(await reveal(path.join(PROJECT_ROOT, 'src', 'a.ts')), { success: true, opened: true });
  assert.deepEqual(await reveal('../outside.md'), { success: true, opened: true });
  assert.deepEqual(launched.map((command) => command.args), [
    ['-R', path.join(PROJECT_ROOT, 'src', 'a.ts')],
    ['-R', path.resolve(PROJECT_ROOT, '..', 'outside.md')],
  ]);
});

test('another machine, a network path, a missing file and an unknown project open nothing', async () => {
  const { service, reveal, launched, touchedPaths } = createFixture();
  await assert.rejects(reveal('src/a.ts', REMOTE), hasCode('FILE_MANAGER_NOT_AVAILABLE', 403));
  await assert.rejects(reveal('//host/share/a.md'), hasCode('NETWORK_PATH_NOT_ALLOWED', 403));
  assert.deepEqual(touchedPaths, []);
  await assert.rejects(reveal('src/gone.ts'), hasCode('FILE_NOT_FOUND', 404));
  await assert.rejects(
    service.revealInFileManager({ projectId: 'other', targetPath: 'src/a.ts', connection: LOCAL }),
    hasCode('PROJECT_NOT_FOUND', 404),
  );
  assert.deepEqual(launched, []);
});

test('asking again within a second opens no second window', async () => {
  const { reveal, launched, clock } = createFixture();
  const answers = await Promise.all([reveal('src/a.ts'), reveal('src/a.ts')]);
  assert.deepEqual(answers.map((answer) => answer.opened).sort(), [false, true]);
  assert.equal((await reveal('src/b.ts')).opened, true, 'another file is not held back');

  clock.now += 999;
  assert.equal((await reveal('src/a.ts')).opened, false);
  clock.now += 1;
  assert.equal((await reveal('src/a.ts')).opened, true);
  assert.equal(launched.length, 3);
});

test('the same file in other letter case counts as the same on Windows', { skip: !IS_WINDOWS }, async () => {
  const { reveal } = createFixture();
  assert.equal((await reveal('src/a.ts')).opened, true);
  assert.equal((await reveal('SRC/A.ts')).opened, false);
});

test('a file manager that does not start is an error, and can be tried again at once', async () => {
  const { reveal, options } = createFixture({ launchError: new Error('spawn xdg-open ENOENT') });
  await assert.rejects(reveal('src/a.ts'), hasCode('FILE_MANAGER_FAILED', 500));
  options.launchError = undefined;
  assert.equal((await reveal('src/a.ts')).opened, true);
});

test('the reveal routes hand over the connection and the path', async () => {
  const calls: unknown[] = [];
  const app = express();
  app.use(express.json());
  app.use('/api/file-tree', createFileTreeBrowseRouter({
    listDirectory: async () => ({ entries: [] }),
    searchFiles: async () => ({ entries: [], hasMore: false, coverage: 'complete' }),
    resolveFileReference: async () => ({ path: null, type: null }),
  }, {
    readFileManagerStatus: (connection) => {
      calls.push([connection.remoteAddress, connection.headers.host]);
      return { available: true };
    },
    revealInFileManager: async ({ projectId, targetPath, connection }) => {
      calls.push([projectId, targetPath, connection.remoteAddress, connection.headers['x-forwarded-for']]);
      return { success: true, opened: true };
    },
  }, { error: () => undefined }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try {
    const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    const base = `http://${host}/api/file-tree`;
    assert.deepEqual(await (await fetch(`${base}/file-manager`)).json(), { available: true });
    const post = (body: unknown) => fetch(`${base}/projects/project-1/reveal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '8.8.8.8' },
      body: JSON.stringify(body),
    });
    assert.deepEqual(await (await post({ path: 'D:/a.md' })).json(), { success: true, opened: true });
    assert.equal((await post({})).status, 400);
    assert.deepEqual(calls, [['127.0.0.1', host], ['project-1', 'D:/a.md', '127.0.0.1', '8.8.8.8']]);
  } finally {
    server.close();
  }
});
