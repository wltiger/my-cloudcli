/**
 * chokidar's polling guard drops a change whose mtime did not move once the
 * file's atime is past its mtime — what Codex's appends on Windows look like.
 * The watcher turns that dropped case back into a change through chokidar's
 * `raw` event. Fork-owned (see fork-customizations.md).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import chokidar from 'chokidar';

import { readCodexSessionTimestamps } from '@/modules/providers/list/codex/codex-session-timestamps.js';
import { isDroppedPollingChange, onDroppedPollingChange } from '@/modules/providers/services/watcher-dropped-change.js';

const stats = (size: number, mtimeMs: number, atimeMs: number) => ({ size, mtimeMs, atimeMs });

test('only a grown file whose mtime stayed while its atime is past it counts as dropped', () => {
  const prev = stats(100, 1_000, 1_000);

  assert.equal(isDroppedPollingChange('change', { prev, curr: stats(200, 1_000, 5_000) }), true);

  // chokidar reports these itself: the mtime moved, or the atime is not past it.
  assert.equal(isDroppedPollingChange('change', { prev, curr: stats(200, 2_000, 5_000) }), false);
  assert.equal(isDroppedPollingChange('change', { prev, curr: stats(200, 1_000, 1_000) }), false);
  assert.equal(isDroppedPollingChange('change', { prev, curr: stats(200, 1_000, 0) }), false);
  // Only the access time moved: nothing changed.
  assert.equal(isDroppedPollingChange('change', { prev, curr: stats(100, 1_000, 5_000) }), false);
  // Native (non-polling) raw events carry no stats; other events are not changes.
  assert.equal(isDroppedPollingChange('change', { watchedPath: '/x' }), false);
  assert.equal(isDroppedPollingChange('rename', { prev, curr: stats(200, 1_000, 5_000) }), false);
  assert.equal(isDroppedPollingChange('change', null), false);
});

test('a polling watcher drops a frozen-mtime append, and the raw event still reports it', { timeout: 30_000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'watch-dropped-'));
  const filePath = path.join(dir, 'rollout.jsonl');
  await fs.writeFile(filePath, '{"type":"session_meta"}\n');
  const { mtime } = await fs.stat(filePath);
  // Something read the file an hour later: its atime is past the mtime.
  const later = new Date(mtime.getTime() + 60 * 60_000);
  await fs.utimes(filePath, later, mtime);

  const changes: string[] = [];
  const recovered: string[] = [];
  // The watcher's own options, with a short interval.
  const watcher = chokidar.watch(dir, {
    persistent: true,
    ignoreInitial: true,
    usePolling: true,
    interval: 1_000,
    binaryInterval: 1_000,
  });
  watcher.on('change', (changed: string) => changes.push(changed));
  // The same registration the sessions watcher uses.
  onDroppedPollingChange(watcher, (changed) => recovered.push(changed));

  try {
    await new Promise<void>((resolve) => watcher.once('ready', () => resolve()));

    // Codex's append on Windows: the content grows, the mtime does not move.
    const handle = await fs.open(filePath, 'a');
    await handle.write('{"type":"event_msg","payload":{"type":"task_complete"}}\n');
    await handle.utimes(later, mtime);
    await handle.close();

    for (let attempt = 0; attempt < 50 && recovered.length === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.deepEqual(recovered, [filePath]);
    assert.deepEqual(changes, [], 'chokidar itself reports nothing for this append');
  } finally {
    await watcher.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('on Windows a Codex rollout is as recent as its ctime when its mtime stays put; elsewhere its mtime counts', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-timestamps-'));
  const filePath = path.join(dir, 'rollout.jsonl');
  try {
    await fs.writeFile(filePath, '{}\n');
    const frozen = new Date('2026-12-04T16:03:38.652Z');
    await fs.utimes(filePath, frozen, frozen);
    const { ctimeMs } = await fs.stat(filePath);

    const timestamps = await readCodexSessionTimestamps(filePath);
    if (process.platform === 'win32') {
      assert.equal(timestamps.updatedAt, new Date(ctimeMs).toISOString());
      assert.ok(Date.parse(timestamps.updatedAt as string) > frozen.getTime());
    } else {
      // A chmod or rename moves the ctime too, and is no new activity.
      assert.equal(timestamps.updatedAt, frozen.toISOString());
    }

    assert.deepEqual(await readCodexSessionTimestamps(path.join(dir, 'missing.jsonl')), {});
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
