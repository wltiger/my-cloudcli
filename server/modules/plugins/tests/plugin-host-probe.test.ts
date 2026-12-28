import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { startPluginServer, stopPluginServer } from '@/modules/plugins/plugin-process.service.js';

/**
 * Stands in for a plugin server: it probes a process the way the terminal plugin
 * probes its host, and reports the outcome through the port of its ready line.
 */
const PROBING_PLUGIN = `
const { spawnSync, spawn } = require('node:child_process');

const probe = (pid) => {
  try { return process.kill(pid, 0) ? 'alive' : 'false'; } catch (error) { return error.code; }
};

const exited = spawnSync(process.execPath, ['-e', '']).pid;
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
const childAlive = probe(child.pid);
child.on('exit', () => {
  // PID 4 is the Windows System process: it always runs and never lets us open it.
  const ok = probe(4) === 'alive' && probe(exited) === 'ESRCH' && childAlive === 'alive';
  console.error(JSON.stringify({ system: probe(4), exited: probe(exited), childAlive }));
  console.log(JSON.stringify({ ready: true, port: ok ? 1 : 2 }));
});
process.kill(child.pid);
setInterval(() => {}, 1000);
`;

test('a plugin server sees a process it may not terminate as alive', { skip: process.platform !== 'win32' }, async () => {
  const pluginDir = await mkdtemp(path.join(os.tmpdir(), 'plugin-host-probe-'));
  try {
    await writeFile(path.join(pluginDir, 'server.cjs'), PROBING_PLUGIN);
    assert.equal(await startPluginServer('host-probe-fixture', pluginDir, 'server.cjs'), 1);
  } finally {
    await stopPluginServer('host-probe-fixture');
    await rm(pluginDir, { recursive: true, force: true });
  }
});
