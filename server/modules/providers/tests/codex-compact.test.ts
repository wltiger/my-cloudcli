import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import type { TestContext } from 'node:test';

import { Codex } from '@openai/codex-sdk';

import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { providerTokenUsageService } from '@/modules/providers/services/provider-token-usage.service.js';
import type { AnyRecord, CodexAppServerConnection, ProviderRuntimeContext } from '@/shared/types.js';

// Needs --experimental-test-module-mocks (already in `npm test`).
// The daemon through which the Codex TUI shares its threads: none unless a test sets one.
let sharedThread: { connection: CodexAppServerConnection; active: boolean } | null = null;
mock.module('@/modules/providers/list/codex/codex-daemon.client.js', {
  namedExports: {
    findSharedCodexThread: async () => sharedThread,
    listActiveCodexThreads: async () => [],
    subscribeSharedCodexThread: async () => async () => {},
  },
});
const { codexRuntime } = await import('@/modules/providers/list/codex/codex-runtime.provider.js');

const THREAD = 'native-thread';
const FOCUS = 'keep the API schema';

/**
 * A fake Codex app-server holding one native thread. `script` handles every
 * request the base does not, with `method`, `id`, `params`, `reply`, `send`,
 * `notify`, `usage` and `compactTurn` in scope. Every request is logged.
 */
function useFakeAppServer(t: TestContext, script: string) {
  const log = path.join(os.tmpdir(), `codex-compact-${randomUUID()}.jsonl`);
  t.after(() => rmSync(log, { force: true }));
  const source = `
    const fs = require('node:fs');
    const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
    const notify = (method, value) => send({ method, params: { threadId: ${JSON.stringify(THREAD)}, ...value } });
    const usage = (totalTokens) => ({
      total: { inputTokens: 0, outputTokens: 0, totalTokens },
      last: { inputTokens: 0, outputTokens: 0, totalTokens },
      modelContextWindow: 258400,
    });
    const compaction = (turnId, itemId, post) => {
      notify('item/started', { turnId, item: { type: 'contextCompaction', id: itemId }, startedAtMs: 1000 });
      notify('thread/tokenUsage/updated', { turnId, tokenUsage: usage(post) });
      notify('item/completed', { turnId, item: { type: 'contextCompaction', id: itemId }, completedAtMs: 2600 });
    };
    const compactTurn = (post) => {
      notify('turn/started', { turn: { id: 'compact-turn', status: 'inProgress', error: null } });
      compaction('compact-turn', 'compaction-item', post);
      notify('turn/completed', { turn: { id: 'compact-turn', status: 'completed', error: null } });
    };
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      const { method, id, params } = JSON.parse(line);
      if (!method) return;
      fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ method, params }) + '\\n');
      const reply = (result) => send({ id, result });
      if (method === 'initialize') return reply({});
      if (method === 'experimentalFeature/list') return reply({ data: [] });
      if (method === 'thread/resume') return reply({ thread: { id: ${JSON.stringify(THREAD)} } });
      ${script}
    });`;
  const launches = t.mock.method(codexAppServer, 'resolveCommand', () => ({ command: process.execPath, args: ['-e', source, '--'], env: process.env }));
  return {
    launches,
    /** What the run asked Codex for, beyond the handshake. */
    requests(): AnyRecord[] {
      let text = '';
      try { text = readFileSync(log, 'utf8'); } catch { return []; }
      return text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as AnyRecord)
        .filter(({ method }) => !['initialize', 'initialized', 'experimentalFeature/list'].includes(method));
    },
  };
}

/** The session's usage as last recorded in its rollout, read when the run has none of its own. */
function useRecordedUsage(t: TestContext, used: number) {
  t.mock.method(providerTokenUsageService, 'getCodexThreadUsage', async (threadId: string) => {
    assert.equal(threadId, THREAD);
    return { used, total: 258_400, inputTokens: used, outputTokens: 0, breakdown: { input: used, output: 0 } };
  });
}

/**
 * Runs one message the way the chat gateway does. Everything the run emits
 * lands in `timeline`, both what it writes and what it hands the normalizer
 * (recorded as `{ normalized }`).
 */
async function send(command: string, sessionId: string, options: {
  providerSessionId?: string | null;
  runtimeOptions?: AnyRecord;
  onMessage?: (message: AnyRecord) => void;
} = {}) {
  const timeline: AnyRecord[] = [];
  const context: ProviderRuntimeContext = {
    resolveProviderSessionId: () => (options.providerSessionId === undefined ? THREAD : options.providerSessionId),
    resolveResumeModel: async () => undefined,
    getProviderModels: async () => ({ OPTIONS: [], DEFAULT: '' }),
    normalizeMessage: (raw) => {
      timeline.push({ normalized: raw });
      return [];
    },
    isProviderInstalled: async () => true,
  };
  await codexRuntime.run(command, {
    sessionId,
    onCodexQuestionReply: async () => false,
    useSharedCodex: true,
    ...options.runtimeOptions,
  }, {
    userId: null,
    isWebSocketWriter: true,
    send: (value) => {
      timeline.push(value as AnyRecord);
      options.onMessage?.(value as AnyRecord);
    },
  }, context);
  return timeline;
}

const compactionRows = (timeline: AnyRecord[]) => timeline.filter((message) => message.compact);
const methods = (requests: AnyRecord[]) => requests.map(({ method }) => method);

test('/compact compacts the thread over app-server and turns its running row into the result', { timeout: 10000 }, async (t) => {
  const fake = useFakeAppServer(t, `
    if (method === 'thread/compact/start') {
      reply({});
      compactTurn(25618);
    }`);
  useRecordedUsage(t, 22_823);

  const timeline = await send('/compact', 'compact-plain');

  assert.deepEqual(methods(fake.requests()), ['thread/resume', 'thread/compact/start']);
  assert.deepEqual(fake.requests()[1].params, { threadId: THREAD });
  const rows = compactionRows(timeline);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].compact, { phase: 'running', trigger: 'manual' });
  assert.equal(rows[0].content, 'Compacting conversation…');
  assert.equal(rows[1].id, rows[0].id);
  // The context after a compaction can be larger than before it.
  assert.deepEqual(rows[1].compact, { phase: 'done', trigger: 'manual', preTokens: 22_823, postTokens: 25_618, durationMs: 1600 });
  assert.equal(rows[1].content, 'Compacted · manual · 23k → 26k tokens · 2s');
  assert.equal(rows[1].kind, 'text');
  assert.equal(rows[1].role, 'assistant');

  // The usage display gets the new number as the compaction ends, not only at the turn's end.
  const afterDone = timeline[timeline.indexOf(rows[1]) + 1];
  assert.equal(afterDone?.text, 'token_budget');
  assert.equal(afterDone?.tokenBudget.used, 25_618);
  assert.equal(timeline.at(-1)?.kind, 'complete');
  assert.equal(timeline.at(-1)?.exitCode, 0);
  assert.ok(!timeline.some((message) => message.kind === 'error'));
});

test('/compact <focus> first sends the focus in one tagged message and compacts after that turn completes', { timeout: 10000 }, async (t) => {
  const fake = useFakeAppServer(t, `
    if (method === 'turn/start') {
      reply({ turn: { id: 'focus-turn' } });
      notify('turn/started', { turn: { id: 'focus-turn', status: 'inProgress', error: null } });
      notify('item/started', { turnId: 'focus-turn', item: { type: 'userMessage', id: 'user-1', content: params.input } });
      notify('item/started', { turnId: 'focus-turn', item: { type: 'commandExecution', id: 'cmd-1', command: 'ls', status: 'inProgress' } });
      notify('item/completed', { turnId: 'focus-turn', item: { type: 'commandExecution', id: 'cmd-1', command: 'ls', status: 'completed', aggregatedOutput: 'a', exitCode: 0 } });
      notify('item/completed', { turnId: 'focus-turn', item: { type: 'agentMessage', id: 'call_auq', delivery: 'async', questions: [{ title: 'Which schema?', options: ['v1', 'v2'] }] } });
      notify('item/completed', { turnId: 'focus-turn', item: { type: 'agentMessage', id: 'ok-1', text: 'OK' } });
      notify('thread/tokenUsage/updated', { turnId: 'focus-turn', tokenUsage: usage(30000) });
      setTimeout(() => {
        globalThis.focusDone = true;
        notify('turn/completed', { turn: { id: 'focus-turn', status: 'completed', error: null } });
      }, 50);
    }
    if (method === 'thread/compact/start') {
      if (!globalThis.focusDone) process.exit(1);
      reply({});
      compactTurn(12000);
    }`);
  useRecordedUsage(t, 22_823);

  const timeline = await send(`/compact ${FOCUS}`, 'compact-focus');

  const requests = fake.requests();
  assert.deepEqual(methods(requests), ['thread/resume', 'turn/start', 'thread/compact/start']);
  const sent = requests[1].params.input.map((item: AnyRecord) => item.text).join('\n');
  assert.equal(sent.split('<compact_focus>').length - 1, 1);
  assert.equal(sent.split('</compact_focus>').length - 1, 1);
  assert.ok(sent.includes(`<compact_focus>${FOCUS}</compact_focus>`));

  // The focus message and the plain reply are hidden; the rest of the turn shows.
  assert.ok(!timeline.some((message) => message.kind === 'text' && message.role === 'user'));
  const normalized = timeline.filter((message) => message.normalized).map((message) => message.normalized);
  assert.ok(!normalized.some((event) => event.itemType === 'agent_message'));
  assert.ok(normalized.some((event) => event.itemType === 'command_execution' && event.itemId === 'cmd-1'));
  assert.ok(timeline.some((message) => message.kind === 'tool_use' && message.toolName === 'AskUserQuestion' && message.toolId === 'call_auq'));

  const rows = compactionRows(timeline);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].id, rows[0].id);
  assert.deepEqual(rows[1].compact, {
    phase: 'done', trigger: 'manual', focus: FOCUS, preTokens: 30_000, postTokens: 12_000, durationMs: 1600,
  });
  assert.equal(rows[1].content, `Compacted · manual · 30k → 12k tokens · 2s · focus: ${FOCUS}`);
  assert.equal(timeline.at(-1)?.exitCode, 0);
});

for (const ending of [
  { status: 'interrupted', error: null, content: 'Compaction cancelled', exitCode: 0 },
  { status: 'failed', error: { message: 'model overloaded' }, content: 'Compaction failed: model overloaded', exitCode: 1 },
]) {
  test(`a focus turn that ends ${ending.status} never compacts`, { timeout: 10000 }, async (t) => {
    const fake = useFakeAppServer(t, `
      if (method === 'turn/start') {
        reply({ turn: { id: 'focus-turn' } });
        notify('turn/started', { turn: { id: 'focus-turn', status: 'inProgress', error: null } });
        notify('turn/completed', { turn: { id: 'focus-turn', status: ${JSON.stringify(ending.status)}, error: ${JSON.stringify(ending.error)} } });
      }`);
    useRecordedUsage(t, 22_823);

    const timeline = await send(`/compact ${FOCUS}`, `compact-focus-${ending.status}`);

    assert.deepEqual(methods(fake.requests()), ['thread/resume', 'turn/start']);
    const rows = compactionRows(timeline);
    assert.equal(rows.length, 2);
    assert.equal(rows[1].id, rows[0].id);
    assert.equal(rows[1].compact.phase, 'failed');
    assert.equal(rows[1].content, ending.content);
    if (ending.status === 'interrupted') assert.equal(rows[1].compact.error, 'cancelled');
    assert.equal(timeline.at(-1)?.kind, 'complete');
    assert.equal(timeline.at(-1)?.exitCode, ending.exitCode);
    // The row says why; no second error message repeats it.
    assert.ok(!timeline.some((message) => message.kind === 'error'));
  });
}

test('an auto compaction inside a normal turn shows its own row while the turn goes on', { timeout: 10000 }, async (t) => {
  useFakeAppServer(t, `
    if (method === 'turn/start') {
      reply({ turn: { id: 'turn-1' } });
      notify('turn/started', { turn: { id: 'turn-1', status: 'inProgress', error: null } });
      notify('thread/tokenUsage/updated', { turnId: 'turn-1', tokenUsage: usage(230000) });
      compaction('turn-1', 'auto-1', 41000);
      notify('item/completed', { turnId: 'turn-1', item: { type: 'agentMessage', id: 'answer-1', text: 'Done.' } });
      notify('turn/completed', { turn: { id: 'turn-1', status: 'completed', error: null } });
    }`);
  useRecordedUsage(t, 1);

  const timeline = await send('Refactor the module', 'compact-auto');

  const rows = compactionRows(timeline);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, 'auto-1');
  assert.deepEqual(rows[0].compact, { phase: 'running', trigger: 'auto' });
  assert.equal(rows[1].id, 'auto-1');
  assert.deepEqual(rows[1].compact, { phase: 'done', trigger: 'auto', preTokens: 230_000, postTokens: 41_000, durationMs: 1600 });
  assert.equal(rows[1].content, 'Compacted · auto · 230k → 41k tokens · 2s');
  const answer = timeline.findIndex((message) => message.normalized?.itemType === 'agent_message');
  assert.ok(timeline.indexOf(rows[1]) < answer);
  assert.equal(timeline[timeline.indexOf(rows[1]) + 1]?.tokenBudget?.used, 41_000);
  assert.equal(timeline.at(-1)?.exitCode, 0);
});

for (const during of ['focus turn', 'compaction'] as const) {
  test(`Stop during the ${during} ends the compaction row as cancelled`, { timeout: 10000 }, async (t) => {
    const fake = useFakeAppServer(t, `
      if (method === 'turn/start') {
        reply({ turn: { id: 'focus-turn' } });
        notify('turn/started', { turn: { id: 'focus-turn', status: 'inProgress', error: null } });
      }
      if (method === 'thread/compact/start') {
        reply({});
        notify('turn/started', { turn: { id: 'compact-turn', status: 'inProgress', error: null } });
        notify('item/started', { turnId: 'compact-turn', item: { type: 'contextCompaction', id: 'compaction-item' }, startedAtMs: 1000 });
      }`);
    useRecordedUsage(t, 22_823);
    const sessionId = `compact-stop-${during.replace(' ', '-')}`;

    const timeline = await send(during === 'focus turn' ? `/compact ${FOCUS}` : '/compact', sessionId, {
      onMessage: (message) => {
        if (message.text === 'Running…') setTimeout(() => codexRuntime.abort(sessionId), 100);
      },
    });

    assert.deepEqual(methods(fake.requests()), ['thread/resume', during === 'focus turn' ? 'turn/start' : 'thread/compact/start']);
    const rows = compactionRows(timeline);
    assert.equal(rows.length, 2);
    assert.equal(rows[1].id, rows[0].id);
    assert.deepEqual(rows[1].compact, {
      phase: 'failed', error: 'cancelled', trigger: 'manual', ...(during === 'focus turn' ? { focus: FOCUS } : {}),
    });
    assert.equal(rows[1].content, 'Compaction cancelled');
  });
}

test('a compact Codex rejects shows why it failed', { timeout: 10000 }, async (t) => {
  useFakeAppServer(t, `
    if (method === 'thread/compact/start') send({ id, error: { code: -32600, message: 'compaction is unavailable' } });`);
  useRecordedUsage(t, 22_823);

  const timeline = await send('/compact', 'compact-rejected');

  const rows = compactionRows(timeline);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].id, rows[0].id);
  assert.deepEqual(rows[1].compact, { phase: 'failed', error: 'compaction is unavailable', trigger: 'manual' });
  assert.equal(rows[1].content, 'Compaction failed: compaction is unavailable');
  assert.equal(timeline.at(-1)?.kind, 'complete');
  assert.equal(timeline.at(-1)?.exitCode, 1);
  assert.ok(!timeline.some((message) => message.kind === 'error'));
});

test('a compaction turn that fails shows why', { timeout: 10000 }, async (t) => {
  useFakeAppServer(t, `
    if (method === 'thread/compact/start') {
      reply({});
      notify('turn/started', { turn: { id: 'compact-turn', status: 'inProgress', error: null } });
      notify('item/started', { turnId: 'compact-turn', item: { type: 'contextCompaction', id: 'compaction-item' }, startedAtMs: 1000 });
      notify('turn/completed', { turn: { id: 'compact-turn', status: 'failed', error: { message: 'remote compact failed', codexErrorInfo: 'other' } } });
    }`);
  useRecordedUsage(t, 22_823);

  const timeline = await send('/compact', 'compact-turn-failed');

  const rows = compactionRows(timeline);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].id, rows[0].id);
  assert.equal(rows[1].compact.phase, 'failed');
  assert.equal(rows[1].content, 'Compaction failed: remote compact failed');
  assert.ok(!rows.some((row) => row.compact.phase === 'done'));
  assert.equal(timeline.at(-1)?.exitCode, 1);
});

test('a message that only starts like /compact goes to Codex as an ordinary turn', { timeout: 10000 }, async (t) => {
  const fake = useFakeAppServer(t, `
    if (method === 'turn/start') {
      reply({ turn: { id: 'turn-1' } });
      notify('turn/started', { turn: { id: 'turn-1', status: 'inProgress', error: null } });
      notify('turn/completed', { turn: { id: 'turn-1', status: 'completed', error: null } });
    }`);

  const timeline = await send('/compactness of this module?', 'compact-lookalike');

  assert.deepEqual(methods(fake.requests()), ['thread/resume', 'turn/start']);
  assert.equal(fake.requests()[1].params.input[0].text, '/compactness of this module?');
  assert.equal(compactionRows(timeline).length, 0);
});

test('/compact in a chat without a Codex thread is refused', { timeout: 10000 }, async (t) => {
  const fake = useFakeAppServer(t, '');

  const timeline = await send('/compact', 'compact-no-thread', { providerSessionId: null });

  assert.equal(fake.launches.mock.callCount(), 0);
  assert.match(timeline.find((message) => message.kind === 'error')?.content, /no Codex session to compact/);
  assert.equal(timeline.at(-1)?.exitCode, 1);
  assert.equal(compactionRows(timeline).length, 0);
});

test('/compact on a thread open in the Codex TUI is refused without asking Codex anything', { timeout: 10000 }, async (t) => {
  const fake = useFakeAppServer(t, '');
  const calls: string[] = [];
  sharedThread = {
    connection: { call: async (method) => { calls.push(method); return {}; }, onNotification: () => () => {}, onExit: () => () => {} },
    active: false,
  };
  t.after(() => { sharedThread = null; });

  const timeline = await send('/compact', 'compact-shared');

  assert.deepEqual(calls, []);
  assert.equal(fake.launches.mock.callCount(), 0);
  assert.match(timeline.find((message) => message.kind === 'error')?.content, /open in the Codex TUI; use \/compact there/);
  assert.equal(compactionRows(timeline).length, 0);
});

test('a queued /compact, sent without a browser, still compacts over app-server', { timeout: 10000 }, async (t) => {
  const fake = useFakeAppServer(t, `
    if (method === 'thread/compact/start') {
      reply({});
      compactTurn(25618);
    }`);
  useRecordedUsage(t, 22_823);
  const sdk = t.mock.method(Codex.prototype, 'resumeThread', () => {
    throw new Error('the SDK exec path must not run a /compact');
  });

  const timeline = await send('/compact', 'compact-detached', { runtimeOptions: { codexInteractiveBrowser: false } });

  assert.equal(sdk.mock.callCount(), 0);
  assert.equal(methods(fake.requests()).filter((method) => method === 'thread/compact/start').length, 1);
  assert.equal(compactionRows(timeline).at(-1)?.compact.phase, 'done');
  assert.equal(timeline.at(-1)?.exitCode, 0);
});

for (const during of ['focus turn', 'compaction'] as const) {
  test(`a steer during the ${during} is refused, so the message waits in the queue`, { timeout: 10000 }, async (t) => {
    const fake = useFakeAppServer(t, `
      if (method === 'turn/start') {
        reply({ turn: { id: 'focus-turn' } });
        notify('turn/started', { turn: { id: 'focus-turn', status: 'inProgress', error: null } });
        setTimeout(() => notify('turn/completed', { turn: { id: 'focus-turn', status: 'completed', error: null } }), 300);
      }
      if (method === 'thread/compact/start') {
        reply({});
        notify('turn/started', { turn: { id: 'compact-turn', status: 'inProgress', error: null } });
        setTimeout(() => compactTurn(25618), 300);
      }
      if (method === 'turn/steer') send({ id, result: { turnId: params.expectedTurnId } });`);
    useRecordedUsage(t, 22_823);
    const sessionId = `compact-steer-${during.replace(' ', '-')}`;
    const steers: Promise<boolean>[] = [];
    let running = 0;

    await send(during === 'focus turn' ? `/compact ${FOCUS}` : '/compact', sessionId, {
      onMessage: (message) => {
        if (message.text !== 'Running…' || (running += 1) > 1) return;
        steers.push(codexRuntime.steer(sessionId, 'one more thing', { messageId: randomUUID() }, {
          resolveProviderSessionId: () => THREAD,
          resolveResumeModel: async () => undefined,
          getProviderModels: async () => ({ OPTIONS: [], DEFAULT: '' }),
          normalizeMessage: () => [],
          isProviderInstalled: async () => true,
        }));
      },
    });

    assert.deepEqual(await Promise.all(steers), [false]);
    assert.ok(!methods(fake.requests()).includes('turn/steer'));
  });
}

test('a steer Codex refuses as not steerable is reported as refused, so it waits in the queue', { timeout: 10000 }, async (t) => {
  const fake = useFakeAppServer(t, `
    if (method === 'turn/start') {
      reply({ turn: { id: 'turn-1' } });
      notify('turn/started', { turn: { id: 'turn-1', status: 'inProgress', error: null } });
    }
    if (method === 'turn/steer') {
      send({ id, error: { code: -32600, message: 'cannot steer a compact turn', data: {
        message: 'cannot steer a compact turn', codexErrorInfo: { activeTurnNotSteerable: { turnKind: 'compact' } }, additionalDetails: null,
      } } });
      notify('turn/completed', { turn: { id: 'turn-1', status: 'completed', error: null } });
    }`);
  const sessionId = 'steer-not-steerable';
  let steered: Promise<boolean> | undefined;

  await send('Keep going', sessionId, {
    onMessage: (message) => {
      if (message.text !== 'Running…') return;
      steered = codexRuntime.steer(sessionId, 'one more thing', { messageId: randomUUID() }, {
        resolveProviderSessionId: () => THREAD,
        resolveResumeModel: async () => undefined,
        getProviderModels: async () => ({ OPTIONS: [], DEFAULT: '' }),
        normalizeMessage: () => [],
        isProviderInstalled: async () => true,
      });
    },
  });

  assert.equal(await steered, false);
  assert.ok(methods(fake.requests()).includes('turn/steer'));
});

const steerContext: ProviderRuntimeContext = {
  resolveProviderSessionId: () => THREAD,
  resolveResumeModel: async () => undefined,
  getProviderModels: async () => ({ OPTIONS: [], DEFAULT: '' }),
  normalizeMessage: () => [],
  isProviderInstalled: async () => true,
};

for (const text of ['/compact', `/compact ${FOCUS}`]) {
  test(`a steered ${JSON.stringify(text)} is refused instead of joining the running turn as text`, { timeout: 10000 }, async (t) => {
    const fake = useFakeAppServer(t, `
      if (method === 'turn/start') {
        reply({ turn: { id: 'turn-1' } });
        notify('turn/started', { turn: { id: 'turn-1', status: 'inProgress', error: null } });
        setTimeout(() => notify('turn/completed', { turn: { id: 'turn-1', status: 'completed', error: null } }), 300);
      }
      if (method === 'turn/steer') send({ id, result: { turnId: params.expectedTurnId } });`);
    const sessionId = `steer-compact-${text.length}`;
    let steered: Promise<boolean> | undefined;

    await send('Keep going', sessionId, {
      onMessage: (message) => {
        if (message.text === 'Running…') steered = codexRuntime.steer(sessionId, text, { messageId: randomUUID() }, steerContext);
      },
    });

    assert.equal(await steered, false);
    assert.ok(!methods(fake.requests()).includes('turn/steer'));
  });
}

test('a steered /compact is refused on a thread the Codex TUI is running', async (t) => {
  const calls: string[] = [];
  sharedThread = {
    connection: {
      call: async (method) => {
        calls.push(method);
        return method === 'thread/turns/list' ? { data: [{ id: 'tui-turn', status: 'inProgress' }] } : {};
      },
      onNotification: () => () => {},
      onExit: () => () => {},
    },
    active: true,
  };
  t.after(() => { sharedThread = null; });

  assert.equal(await codexRuntime.steer('steer-compact-tui', `/compact ${FOCUS}`, { messageId: randomUUID() }, steerContext), false);
  assert.ok(!calls.includes('turn/steer'));
});

for (const read of ['resolves', 'fails'] as const) {
  test(`a /compact result row waits for the recorded usage it started from (the read ${read})`, { timeout: 10000 }, async (t) => {
    useFakeAppServer(t, `
      if (method === 'thread/compact/start') {
        reply({});
        compactTurn(25618);
      }`);
    // A large rollout: its read ends well after the compaction does.
    t.mock.method(providerTokenUsageService, 'getCodexThreadUsage', () => new Promise((resolve, reject) => setTimeout(() => {
      if (read === 'fails') reject(new Error('the rollout could not be read'));
      else resolve({ used: 22_823, total: 258_400, inputTokens: 22_823, outputTokens: 0, breakdown: { input: 22_823, output: 0 } });
    }, 500)));

    const timeline = await send('/compact', `compact-slow-read-${read}`);

    const rows = compactionRows(timeline);
    assert.equal(rows.length, 2);
    assert.equal(rows[1].id, rows[0].id);
    // The same words the history gives the row, so a reload does not change it.
    assert.equal(rows[1].content, read === 'resolves'
      ? 'Compacted · manual · 23k → 26k tokens · 2s'
      : 'Compacted · manual · → 26k tokens · 2s');
    assert.ok(timeline.indexOf(rows[1]) < timeline.findIndex((message) => message.kind === 'complete'));
  });
}

test('a plan in the focus turn shows as it does in history; only the plain reply is hidden', { timeout: 10000 }, async (t) => {
  useFakeAppServer(t, `
    if (method === 'turn/start') {
      reply({ turn: { id: 'focus-turn' } });
      notify('turn/started', { turn: { id: 'focus-turn', status: 'inProgress', error: null } });
      notify('item/completed', { turnId: 'focus-turn', item: { type: 'agentMessage', id: 'plan-1', text: '<proposed_plan>\\n1. Keep the schema\\n</proposed_plan>' } });
      notify('item/completed', { turnId: 'focus-turn', item: { type: 'agentMessage', id: 'ok-1', text: 'OK' } });
      notify('thread/tokenUsage/updated', { turnId: 'focus-turn', tokenUsage: usage(30000) });
      notify('turn/completed', { turn: { id: 'focus-turn', status: 'completed', error: null } });
    }
    if (method === 'thread/compact/start') {
      reply({});
      compactTurn(12000);
    }`);
  useRecordedUsage(t, 22_823);

  const timeline = await send(`/compact ${FOCUS}`, 'compact-focus-plan');

  const replies = timeline.filter((message) => message.normalized?.itemType === 'agent_message').map((message) => message.normalized.itemId);
  assert.deepEqual(replies, ['plan-1']);
  assert.equal(compactionRows(timeline).at(-1)?.compact.phase, 'done');
});
