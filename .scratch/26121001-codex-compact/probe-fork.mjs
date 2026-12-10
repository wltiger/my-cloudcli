// Probe: after a compaction, can thread/fork still cut at a turn from before
// it (lastTurnId), and what does the fork remember? Deletes every thread made.
import { spawn } from 'node:child_process';

const cwd = process.argv[2];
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
const turnWaiters = new Map();
const lastText = new Map();

let buf = '';
child.stdout.on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
    let m;
    try { m = JSON.parse(buf.slice(0, i)); } catch { continue; }
    if (m.method && m.id !== undefined) {
      send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'unhandled' } });
      continue;
    }
    if (m.method) {
      const p = m.params ?? {};
      if (m.method === 'item/completed' && p.item?.type === 'agentMessage') lastText.set(p.threadId, p.item.text);
      if (m.method === 'turn/completed') {
        log('turn/completed', p.threadId.slice(-6), p.turn.id, p.turn.status);
        turnWaiters.get(p.threadId)?.(p.turn);
      }
      continue;
    }
    pending.get(m.id)?.(m);
    pending.delete(m.id);
  }
});
const waitTurn = (threadId) => new Promise((r) => turnWaiters.set(threadId, r));
const turn = async (threadId, text) => {
  const w = waitTurn(threadId);
  await call('turn/start', { threadId, effort: 'low', input: [{ type: 'text', text }] });
  const t = await w;
  log('  reply:', JSON.stringify(lastText.get(threadId)));
  return t;
};
setTimeout(() => { log('TIMEOUT'); process.exit(1); }, 300000);

await call('initialize', { clientInfo: { name: 'probe', title: 'probe', version: '0' }, capabilities: {} });
send({ jsonrpc: '2.0', method: 'initialized', params: {} });
const made = [];
const base = (await call('thread/start', { cwd, model: 'gpt-6-luna', sandbox: 'read-only', approvalPolicy: 'never' })).thread.id;
made.push(base);
const t1 = await turn(base, 'Test only. Remember code word APPLE. Reply with exactly: OK');
await turn(base, 'Test only. Remember code word BANANA. Reply with exactly: OK');
let w = waitTurn(base);
await call('thread/compact/start', { threadId: base });
log('compaction turn', (await w).status);

for (const [label, params] of [['fork at turn 1 (before compaction)', { lastTurnId: t1.id }], ['fork whole thread', {}]]) {
  log('===', label);
  try {
    const forked = await call('thread/fork', { threadId: base, cwd, ...params });
    const id = forked.thread.id;
    made.push(id);
    await call('thread/resume', { threadId: id, cwd, excludeTurns: true });
    await turn(id, 'Test only. Which code words did I ask you to remember? Reply with the words only, comma separated.');
  } catch (e) { log('  fork failed:', e.message); }
}

for (const id of made) { try { await call('thread/delete', { threadId: id }); } catch (e) { log('delete failed', id, e.message); } }
log('deleted', made.length);
child.kill();
process.exit(0);
