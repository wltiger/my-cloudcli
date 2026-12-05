/**
 * Codex thread names (`~/.codex/session_index.jsonl`) are the session titles,
 * and a CloudCLI rename is written back with app-server `thread/name/set`.
 * Fork-owned (see fork-customizations.md). Runs against a temporary home and
 * database; the real Codex is never invoked.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { CodexSessionSynchronizer } from '@/modules/providers/list/codex/codex-session-synchronizer.provider.js';
import { readCodexThreadNames } from '@/modules/providers/list/codex/codex-session-titles.js';
import { CodexSessionsProvider } from '@/modules/providers/list/codex/codex-sessions.provider.js';
import {
  closeSessionsWatcher,
  getProviderWatchPaths,
  onUpdate,
} from '@/modules/providers/services/sessions-watcher.service.js';

type CodexHome = {
  homeDir: string;
  codexDir: string;
  indexPath: string;
  writeRollout: (threadId: string, options?: { lastAgentMessage?: string; day?: string }) => Promise<string>;
  appendName: (threadId: string, name: string) => Promise<void>;
};

const patchHomeDir = (nextHomeDir: string) => {
  const original = os.homedir;
  (os as any).homedir = () => nextHomeDir;
  return () => {
    (os as any).homedir = original;
  };
};

async function withCodexHome(runTest: (home: CodexHome) => Promise<void>): Promise<void> {
  const previousDatabasePath = process.env.DATABASE_PATH;
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-titles-'));
  const homeDir = path.join(tempRoot, 'home');
  const codexDir = path.join(homeDir, '.codex');
  const indexPath = path.join(codexDir, 'session_index.jsonl');
  const projectPath = path.join(tempRoot, 'project');
  await fs.mkdir(projectPath, { recursive: true });

  const restoreHomeDir = patchHomeDir(homeDir);
  const home: CodexHome = {
    homeDir,
    codexDir,
    indexPath,
    async writeRollout(threadId, { lastAgentMessage, day = '05' } = {}) {
      const dir = path.join(codexDir, 'sessions', '2026', '12', day);
      await fs.mkdir(dir, { recursive: true });
      const filePath = path.join(dir, `rollout-2026-12-${day}T00-00-00-${threadId}.jsonl`);
      const lines = [
        { timestamp: '2026-12-05T00:00:00.000Z', type: 'session_meta', payload: { id: threadId, cwd: projectPath, source: 'exec', thread_source: 'user' } },
        ...(lastAgentMessage
          ? [{ timestamp: '2026-12-05T00:01:00.000Z', type: 'event_msg', payload: { type: 'task_complete', last_agent_message: lastAgentMessage } }]
          : []),
      ];
      await fs.writeFile(filePath, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
      return filePath;
    },
    async appendName(threadId, name) {
      await fs.mkdir(codexDir, { recursive: true });
      await fs.appendFile(indexPath, `${JSON.stringify({ id: threadId, thread_name: name, updated_at: '2026-12-05T10:47:18.5Z' })}\n`);
    },
  };

  try {
    closeConnection();
    process.env.DATABASE_PATH = path.join(tempRoot, 'auth.db');
    await fs.writeFile(process.env.DATABASE_PATH, '');
    await initializeDatabase();
    await runTest(home);
  } finally {
    restoreHomeDir();
    await closeSessionsWatcher();
    closeConnection();
    if (previousDatabasePath === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = previousDatabasePath;
    }
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}

const nameOf = (threadId: string) =>
  (sessionsDb.getSessionByProviderSessionId(threadId) ?? sessionsDb.getSessionById(threadId))?.custom_name;

test('the name index is read last line first, skipping lines it cannot parse', async () => {
  await withCodexHome(async (home) => {
    assert.equal((await readCodexThreadNames()).size, 0, 'no index file is an empty map');

    await home.appendName('thread-a', 'first');
    await fs.appendFile(home.indexPath, '{"id":"thread-a","thread_na\n');
    await home.appendName('thread-b', 'other');
    await home.appendName('thread-a', 'second');
    await fs.appendFile(home.indexPath, `${JSON.stringify({ id: 'thread-b', thread_name: '   ' })}\n`);

    assert.deepEqual([...(await readCodexThreadNames()).entries()], [['thread-a', 'second'], ['thread-b', 'other']]);
  });
});

test('the watcher watches the name index, without creating it', () => {
  const restoreHomeDir = patchHomeDir('/tmp/fake-home');
  try {
    const codex = getProviderWatchPaths().filter((entry) => entry.provider === 'codex');
    assert.deepEqual(codex.map((entry) => entry.rootPath), [
      path.join('/tmp/fake-home', '.codex', 'sessions'),
      path.join('/tmp/fake-home', '.codex', 'session_index.jsonl'),
    ]);
    assert.deepEqual(codex.map((entry) => entry.createIfMissing), [undefined, false]);
  } finally {
    restoreHomeDir();
  }
});

test('a rename in the index replaces Untitled and fallback names without touching the rollout', { concurrency: false }, async () => {
  await withCodexHome(async (home) => {
    const untitledRollout = await home.writeRollout('thread-untitled');
    const fallbackRollout = await home.writeRollout('thread-fallback', { lastAgentMessage: '你好！有什么想一起做的吗？' });
    await onUpdate('add', untitledRollout, 'codex');
    await onUpdate('add', fallbackRollout, 'codex');
    assert.equal(nameOf('thread-untitled'), 'Untitled Codex Session');
    assert.equal(nameOf('thread-fallback'), '你好！有什么想一起做的吗？');

    await home.appendName('thread-untitled', '[review-dispatch-codex/sol] 审查一次改动');
    await home.appendName('thread-fallback', 'Respond to greeting');
    await onUpdate('change', home.indexPath, 'codex');

    assert.equal(nameOf('thread-untitled'), '[review-dispatch-codex/sol] 审查一次改动');
    assert.equal(nameOf('thread-fallback'), 'Respond to greeting');

    // A later line for the same thread wins.
    await home.appendName('thread-untitled', 'renamed again');
    await onUpdate('change', home.indexPath, 'codex');
    assert.equal(nameOf('thread-untitled'), 'renamed again');
  });
});

test('an index event reports the last renamed row and nothing when no name changed', { concurrency: false }, async () => {
  await withCodexHome(async (home) => {
    const synchronizer = new CodexSessionSynchronizer();
    await synchronizer.synchronizeFile(await home.writeRollout('thread-a'));
    await synchronizer.synchronizeFile(await home.writeRollout('thread-b'));

    await home.appendName('thread-a', 'A');
    await home.appendName('thread-b', 'B');
    await home.appendName('thread-unknown', 'no row');
    assert.equal(await synchronizer.synchronizeFile(home.indexPath), 'thread-b');
    assert.equal(sessionsDb.getSessionByProviderSessionId('thread-unknown'), null, 'the index never creates rows');

    // Same names again, or the same name with other whitespace: nothing to write.
    await home.appendName('thread-b', '  B  ');
    assert.equal(await synchronizer.synchronizeFile(home.indexPath), null);
  });
});

test('Codex names win over a stored name, also on a row CloudCLI created', { concurrency: false }, async () => {
  await withCodexHome(async (home) => {
    const projectPath = path.join(path.dirname(home.homeDir), 'project');
    sessionsDb.createAppSession('app-session-1', 'codex', projectPath, 'Named by CloudCLI');
    sessionsDb.assignProviderSessionId('app-session-1', 'thread-app');
    const rollout = await home.writeRollout('thread-app', { lastAgentMessage: 'done' });

    // No Codex name yet: the CloudCLI name stays.
    await onUpdate('change', rollout, 'codex');
    assert.equal(sessionsDb.getSessionById('app-session-1')?.custom_name, 'Named by CloudCLI');

    // Renamed in Codex (VS Code, TUI): Codex wins, through the rollout path too.
    await home.appendName('thread-app', 'Named in VS Code');
    await onUpdate('change', rollout, 'codex');
    assert.equal(sessionsDb.getSessionById('app-session-1')?.custom_name, 'Named in VS Code');
  });
});

test('a full scan applies the index to rows earlier scans indexed', { concurrency: false }, async () => {
  await withCodexHome(async (home) => {
    const synchronizer = new CodexSessionSynchronizer();
    await home.writeRollout('thread-old');
    await synchronizer.synchronize();
    assert.equal(nameOf('thread-old'), 'Untitled Codex Session');

    await home.appendName('thread-old', 'Named while CloudCLI was down');
    // The `since` cursor skips the old rollout; the name still arrives.
    await synchronizer.synchronize(new Date(Date.now() + 60_000));
    assert.equal(nameOf('thread-old'), 'Named while CloudCLI was down');
  });
});

test('a thread a session was edited off keeps its row name', { concurrency: false }, async () => {
  await withCodexHome(async (home) => {
    const synchronizer = new CodexSessionSynchronizer();
    const rollout = await home.writeRollout('thread-old');
    await synchronizer.synchronizeFile(rollout);
    sessionsDb.markProviderSessionSuperseded({
      providerSessionId: 'thread-old',
      provider: 'codex',
      sessionId: 'thread-old',
      jsonlPath: rollout,
    });

    await home.appendName('thread-old', 'renamed after the edit');
    assert.equal(await synchronizer.synchronizeFile(home.indexPath), null);
    assert.equal(nameOf('thread-old'), 'Untitled Codex Session');
  });
});

test('CloudCLI renames are written back with thread/name/set, one at a time and in order', { concurrency: false }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-name-set-'));
  const log = path.join(dir, 'events.log');
  const script = path.join(dir, 'fake-app-server.cjs');
  await fs.writeFile(log, '');
  // Logs `received <name>` and `answered <name>`; the first name is answered slowly,
  // the way a slow app-server handshake would make it finish last.
  await fs.writeFile(script, `
const fs = require('node:fs');
const readline = require('node:readline');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  const answer = () => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: {} }) + '\\n');
  if (message.method !== 'thread/name/set') return answer();
  const name = message.params.threadId + ':' + message.params.name;
  fs.appendFileSync(${JSON.stringify(log)}, 'received ' + name + '\\n');
  setTimeout(() => {
    fs.appendFileSync(${JSON.stringify(log)}, 'answered ' + name + '\\n');
    answer();
  }, message.params.name === 'first' ? 800 : 0);
});
`);

  const original = codexAppServer.resolveCommand;
  codexAppServer.resolveCommand = () => ({ command: process.execPath, args: [script], env: process.env });
  try {
    const provider = new CodexSessionsProvider();
    provider.writeSessionTitle('thread-1', 'first');
    provider.writeSessionTitle('thread-1', 'second');

    let events: string[] = [];
    for (let attempt = 0; attempt < 200 && events.length < 4; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      events = (await fs.readFile(log, 'utf8')).split('\n').filter(Boolean);
    }
    assert.deepEqual(events, [
      'received thread-1:first',
      'answered thread-1:first',
      'received thread-1:second',
      'answered thread-1:second',
    ]);
  } finally {
    codexAppServer.resolveCommand = original;
    await fs.rm(dir, { recursive: true, force: true });
  }
});
