import assert from 'node:assert/strict';
import test from 'node:test';

import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { codexInteractive } from '@/modules/providers/list/codex/codex-interactive.provider.js';
import { codexRuntime } from '@/modules/providers/list/codex/codex-runtime.provider.js';
import type { AnyRecord, CodexAppServerConnection } from '@/shared/types.js';

test('a shared Codex send waits for its own native queued turn, not the terminal turn', async () => {
  const calls: string[] = [];
  const events: AnyRecord[] = [];
  let notification: ((method: string, params: unknown) => void) | undefined;
  const emit = (method: string, params: AnyRecord) => notification?.(method, { ...params, threadId: 'native-thread' });
  const shared: CodexAppServerConnection = {
    async call(method, input) {
      calls.push(method);
      if (method === 'thread/queue/add') {
        const submitted = input as AnyRecord;
        assert.equal(submitted.input[0].text, 'send this next');
        emit('turn/completed', { turn: { id: 'terminal-turn' } });
        assert.ok(!events.some((event) => event.type === 'turn.completed'));
        emit('item/started', { turnId: 'next-turn', item: { type: 'userMessage', clientId: submitted.clientUserMessageId } });
        emit('item/completed', { turnId: 'next-turn', item: { type: 'agentMessage', text: 'Native queued answer' } });
        emit('turn/completed', { turn: { id: 'next-turn' } });
        return { queuedSubmission: { id: 'queued-submission' } };
      }
      return {};
    },
    onNotification(handler) {
      notification = handler;
      return () => { notification = undefined; };
    },
    onExit: () => () => {},
  };

  await codexInteractive.run({
    sessionId: 'web-session', threadId: 'native-thread', cwd: process.cwd(),
    input: [{ type: 'text', text: 'send this next' }], signal: new AbortController().signal,
    writer: { send: () => {} }, followUp: async () => false, shared,
    onEvent: (event) => events.push(event),
  });

  assert.deepEqual(calls, ['thread/resume', 'thread/queue/add', 'thread/unsubscribe']);
  assert.deepEqual(events.map((event) => event.type), ['thread.started', 'input.accepted', 'turn.started', 'item.completed', 'turn.completed']);
  assert.equal(events[3].item.text, 'Native queued answer');
});

test('a browser send retries an explicit pre-turn writer conflict without replaying an accepted turn', { timeout: 10000 }, async (t) => {
  const id = '01a25383-5ad4-7522-a719-2508bcba40ab';
  let launches = 0;
  const events: AnyRecord[] = [];

  t.mock.method(codexAppServer, 'resolveCommand', () => {
    launches += 1;
    const source = `
      const id = ${JSON.stringify(id)};
      const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
      require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
        const request = JSON.parse(line);
        if (request.method === 'initialize') send({ id: request.id, result: {} });
        if (request.method === 'experimentalFeature/list') send({ id: request.id, result: { data: [] } });
        if (request.method === 'thread/resume') {
          if (${launches === 1}) send({ id: request.id, error: { code: -32600, message: 'thread ' + id + ' already has an active writer' } });
          else send({ id: request.id, result: { thread: { id } } });
        }
        if (request.method === 'turn/start') {
          send({ id: request.id, result: { turn: { id: 'turn' } } });
          send({ method: 'turn/started', params: { threadId: id, turn: { id: 'turn' } } });
          send({ method: 'turn/completed', params: { threadId: id, turn: { id: 'turn' } } });
        }
      });`;
    return { command: process.execPath, args: ['-e', source, '--'], env: process.env };
  });

  await codexRuntime.run('resume after the terminal exits', {
    sessionId: 'locked-session', onCodexQuestionReply: () => false,
  }, { isWebSocketWriter: true, send: (event) => events.push(event as AnyRecord) }, {
    resolveProviderSessionId: () => id,
    resolveResumeModel: async () => undefined,
    getProviderModels: async () => ({ OPTIONS: [], DEFAULT: '' }),
    normalizeMessage: () => [],
    isProviderInstalled: async () => true,
  });

  assert.equal(launches, 2);
  assert.equal(events.filter((event) => event.text?.includes('release this session')).length, 1);
  assert.equal(events.filter((event) => event.kind === 'error').length, 0);
  assert.equal(events.find((event) => event.kind === 'complete')?.exitCode, 0);
});

test('a lost connection after native queue acceptance reports handoff without submitting again', async () => {
  const events: AnyRecord[] = [];
  let disconnect: (reason: string) => void = () => {};
  let submitted = 0;
  const shared: CodexAppServerConnection = {
    async call(method) {
      if (method !== 'thread/queue/add') return {};
      submitted += 1;
      return { queuedSubmission: { id: 'saved-by-codex' } };
    },
    onNotification: () => () => {},
    onExit(handler) { disconnect = handler; return () => {}; },
  };

  await codexInteractive.run({
    sessionId: 'detached-queue', threadId: 'native-thread', cwd: process.cwd(),
    input: [{ type: 'text', text: 'send this next' }], signal: new AbortController().signal,
    writer: { send: () => disconnect('daemon disconnected') }, followUp: async () => false, shared,
    onEvent: (event) => events.push(event),
  });

  assert.equal(submitted, 1);
  assert.deepEqual(events.map((event) => event.type), ['thread.started', 'input.accepted', 'input.handed_off']);
});
