// Probe: what does thread/compact/start do on Codex app-server, and what lands
// in the live stream and the rollout? Runs one tiny turn, compacts, copies the
// rollout next to this script, then deletes the thread.
import { spawn } from 'node:child_process';
import { copyFileSync } from 'node:fs';

const cwd = process.argv[2];
const out = process.argv[3];
const child = spawn('bash', ['-c', 'codex app-server'], { stdio: ['pipe', 'pipe', 'inherit'] });
let nextId = 1;
const pending = new Map();
const send = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
const call = (method, params) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, (m) => (m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result)));
  send({ jsonrpc: '2.0', id, method, params });
});
const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
let turnDone;

let buf = '';
child.stdout.on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
    let m;
    try { m = JSON.parse(buf.slice(0, i)); } catch { continue; }
    if (m.method && m.id !== undefined) {
      log('SERVER REQUEST', m.method);
      send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'unhandled' } });
      continue;
    }
    if (m.method) {
      if (/delta/i.test(m.method)) continue;
      log(m.method, JSON.stringify(m.params ?? {}).slice(0, 600));
      if (m.method === 'turn/completed') turnDone?.();
      continue;
    }
    pending.get(m.id)?.(m);
    pending.delete(m.id);
  }
});

const waitTurn = () => new Promise((r) => { turnDone = r; });
setTimeout(() => { log('TIMEOUT'); process.exit(1); }, 300000);

await call('initialize', { clientInfo: { name: 'probe', title: 'probe', version: '0' }, capabilities: {} });
send({ jsonrpc: '2.0', method: 'initialized', params: {} });
const started = await call('thread/start', { cwd, model: 'gpt-6-luna', sandbox: 'read-only', approvalPolicy: 'never' });
const threadId = started.thread.id;
log('THREAD', threadId, 'path', started.thread.path);

log('=== TURN 1');
let w = waitTurn();
await call('turn/start', { threadId, effort: 'low', input: [{ type: 'text', text: 'Test only. Reply with the single word: pong. Do not run commands.' }] });
await w;

log('=== COMPACT');
w = waitTurn();
log('compact/start result', JSON.stringify(await call('thread/compact/start', { threadId })));
await w;

log('=== COMPACT AGAIN WHILE A TURN RUNS');
w = waitTurn();
await call('turn/start', { threadId, effort: 'low', input: [{ type: 'text', text: 'Test only. Count from 1 to 40, one number per line. Do not run commands.' }] });
try { log('compact during turn →', JSON.stringify(await call('thread/compact/start', { threadId }))); } catch (e) { log('compact during turn rejected:', e.message); }
await w;

log('=== READ');
const read = await call('thread/read', { threadId, includeTurns: true });
for (const turn of read.thread.turns ?? []) {
  log('turn', turn.id, turn.status, (turn.items ?? []).map((i) => i.type).join(','));
}
if (out && started.thread.path) { copyFileSync(started.thread.path, out); log('copied rollout →', out); }
log('delete', JSON.stringify(await call('thread/delete', { threadId })));
child.kill();
process.exit(0);
