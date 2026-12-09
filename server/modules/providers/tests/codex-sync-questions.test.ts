import assert from 'node:assert/strict';
import test from 'node:test';

import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { codexRuntime } from '@/modules/providers/list/codex/codex-runtime.provider.js';
import type { AnyRecord, ProviderRuntimeContext } from '@/shared/types.js';

const context: ProviderRuntimeContext = {
  resolveProviderSessionId: () => null,
  resolveResumeModel: async () => undefined,
  getProviderModels: async () => ({ OPTIONS: [], DEFAULT: '' }),
  normalizeMessage: () => [],
  isProviderInstalled: async () => true,
};

const questions = [
  { id: 'color', header: 'Color', question: 'Pick a color', isOther: true, isSecret: false, options: [{ label: 'Red', description: 'warm' }, { label: 'Blue', description: 'cool' }] },
  { id: 'size', header: 'Size', question: 'Pick a size', isOther: false, isSecret: false, options: [{ label: 'S', description: 'small' }, { label: 'L', description: 'large' }] },
  { id: 'key', header: 'Key', question: 'Your API key', isOther: true, isSecret: true, options: null },
];

for (const dismiss of [false, true]) {
  test(`Codex sync questions wait for the ${dismiss ? 'dismissal' : 'answers'} and reply to Codex's request`, { timeout: 10000 }, async (t) => {
    const expected = dismiss
      ? { color: { answers: [] }, size: { answers: [] }, key: { answers: [] } }
      : { color: { answers: ['Blue', 'user_note: keep it short'] }, size: { answers: [] }, key: { answers: ['sk-1'] } };
    const fakeServer = `
      const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
      const notify = (method, value) => send({ method, params: { threadId: 'native', ...value } });
      require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
        const { method, id, params, result } = JSON.parse(line);
        if (method === 'initialize') send({ id, result: {} });
        if (method === 'experimentalFeature/list') send({ id, result: { data: [{ name: 'default_mode_request_user_input', stage: 'underDevelopment' }] } });
        if (method === 'thread/start') {
          if (params.config?.['features.default_mode_request_user_input'] !== true || params.developerInstructions) process.exit(1);
          send({ id, result: { thread: { id: 'native' } } });
        }
        if (method === 'turn/start') {
          send({ id, result: { turn: { id: 'turn' } } });
          notify('turn/started', { turn: { id: 'turn' } });
          send({ id: 99, method: 'item/tool/requestUserInput', params: {
            threadId: 'native', turnId: 'turn', itemId: 'call_sync', isBlocking: false, autoResolutionMs: null,
            questions: ${JSON.stringify(questions)},
          } });
        }
        if (id === 99 && result) {
          if (JSON.stringify(result.answers) !== ${JSON.stringify(JSON.stringify(expected))}) process.exit(1);
          notify('turn/completed', { turn: { id: 'turn', status: 'completed' } });
        }
      });`;
    t.mock.method(codexAppServer, 'resolveCommand', () => ({ command: process.execPath, args: ['-e', fakeServer, '--'], env: process.env }));

    const messages: AnyRecord[] = [];
    const liveUpdates: AnyRecord[] = [];
    const sessionId = `sync-${dismiss ? 'dismiss' : 'answer'}`;

    await codexRuntime.run('Ask me two questions', {
      sessionId,
      onCodexQuestionReply: async () => false,
      onCodexQuestionEvent: (event: AnyRecord) => liveUpdates.push(event),
    }, {
      userId: null,
      send: (value) => {
        const message = value as AnyRecord;
        messages.push(message);
        if (message.kind !== 'permission_request') return;
        void codexRuntime.permissions.resolve(message.requestId, dismiss
          ? { allow: false, userId: null }
          : { allow: true, userId: null, updatedInput: { answers: [['Blue'], [], ['sk-1']], annotations: { 'Pick a color': { notes: 'keep it short' } } } });
      },
      isWebSocketWriter: true,
    }, context);

    const prompt = messages.find((message) => message.kind === 'permission_request');
    assert.equal(prompt?.context.answerFormat, 'codex-sync');
    assert.equal(prompt?.input.questions[0].header, 'Color');
    assert.equal(prompt?.input.questions[0].options[1].description, 'cool');
    assert.equal(prompt?.input.questions[1].custom, false);
    assert.equal(prompt?.input.questions[2].secret, true);
    assert.equal(messages.find((message) => message.kind === 'tool_use')?.toolId, 'call_sync');
    assert.ok(messages.some((message) => message.kind === 'complete' && message.exitCode === 0));
    // A sync question lives within its run, so its updates go through the run's writer (replayed on reconnect).
    assert.ok(messages.some((message) => message.kind === 'permission_resolved' && message.requestId === prompt?.requestId));
    assert.equal(liveUpdates.length, 0);
    const result = messages.find((message) => message.kind === 'tool_result');
    assert.deepEqual(result?.toolUseResult, dismiss
      ? { answers: {}, annotations: {} }
      : { answers: { 'Pick a color': 'Blue', 'Your API key': '***' }, annotations: { 'Pick a color': { notes: 'keep it short' } } });
    assert.doesNotMatch(String(result?.content), /sk-1/);
    assert.deepEqual(codexRuntime.permissions.listPending(sessionId), []);
  });
}
