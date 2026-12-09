import assert from 'node:assert/strict';
import test from 'node:test';

import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { codexRuntime } from '@/modules/providers/list/codex/codex-runtime.provider.js';
import type { AnyRecord, ProviderRuntimeContext } from '@/shared/types.js';

const questions = [
  { title: 'First question', options: ['A', 'B', 'C', 'D', 'E', 'F'] },
  { title: 'Second question', options: ['G', 'H'] },
  { title: 'Third question', options: ['I', 'J'] },
  { title: 'Write your answer', options: null },
];

const context: ProviderRuntimeContext = {
  resolveProviderSessionId: () => null,
  resolveResumeModel: async () => undefined,
  getProviderModels: async () => ({ OPTIONS: [], DEFAULT: '' }),
  normalizeMessage: () => [],
  isProviderInstalled: async () => true,
};

for (const answerAfterTurn of [false, true]) {
  test(`Codex async questions accept four answers ${answerAfterTurn ? 'after' : 'during'} a normal turn`, { timeout: 10000 }, async (t) => {
    const fakeServer = `
      const send = (value) => process.stdout.write(JSON.stringify(value) + '\\n');
      const notify = (method, value) => send({ method, params: { threadId: 'native', ...value } });
      const complete = () => {
        notify('thread/tokenUsage/updated', { tokenUsage: {
          total: { inputTokens: 860313, outputTokens: 2954, totalTokens: 863267 },
          last: { inputTokens: 100068, outputTokens: 301, totalTokens: 100369 },
          modelContextWindow: 475000,
        } });
        notify('turn/completed', { turn: { id: 'turn', status: 'completed' } });
      };
      require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
        const { method, id, params } = JSON.parse(line);
        if (method === 'initialize') send({ id, result: {} });
        // Without the sync question feature, the wait rule goes in as developer instructions.
        if (method === 'experimentalFeature/list') send({ id, result: { data: [] } });
        if (method === 'thread/start') {
          if (!params.developerInstructions?.includes('sleep') || params.config) process.exit(1);
          send({ id, result: { thread: { id: 'native' } } });
        }
        if (method === 'turn/start') {
          send({ id, result: { turn: { id: 'turn' } } });
          notify('turn/started', { turn: { id: 'turn' } });
          notify('item/completed', { item: { type: 'agentMessage', id: 'call_auq', delivery: 'async', questions: ${JSON.stringify(questions)} } });
          if (${answerAfterTurn}) complete();
        }
        if (method === 'turn/steer') {
          const json = params.input[0].text.split('\\n')[1];
          const parsed = JSON.parse(json);
          if (params.expectedTurnId !== 'turn' || parsed.length !== 4 || parsed[3].answer !== 'Free text'
            || parsed[0].answer !== 'F\\nuser_note: keep it short' || parsed[1].answer !== '(skipped)'
            || parsed[0].questionItemId !== '["request_user_input_async","call_auq",0]') process.exit(1);
          send({ id, result: { turnId: 'turn' } });
          complete();
        }
      });`;
    t.mock.method(codexAppServer, 'resolveCommand', () => ({ command: process.execPath, args: ['-e', fakeServer, '--'], env: process.env }));

    const messages: AnyRecord[] = [];
    const liveUpdates: AnyRecord[] = [];
    const followUps: string[] = [];
    let finishFollowUp: (result: 'accepted' | false) => void = () => {};
    const sessionId = `async-${answerAfterTurn ? 'idle' : 'running'}`;
    const reply = (requestId: string) => codexRuntime.permissions.resolve(requestId, {
      allow: true,
      userId: null,
      // The second question is left unanswered and goes back as skipped.
      updatedInput: { answers: [['F'], [], ['J'], ['Free text']], annotations: { 'First question': { notes: 'keep it short' } } },
    });

    await codexRuntime.run('Ask me four questions', {
      sessionId,
      onCodexQuestionReply: (text: string) => {
        followUps.push(text);
        return new Promise((resolve) => { finishFollowUp = resolve; });
      },
      onCodexQuestionEvent: (event: AnyRecord) => liveUpdates.push(event),
    }, {
      userId: null,
      send: (value) => {
        const message = value as AnyRecord;
        messages.push(message);
        if (message.kind === 'permission_request' && !answerAfterTurn) void reply(message.requestId);
      },
      isWebSocketWriter: true,
    }, context);

    const prompt = messages.find((message) => message.kind === 'permission_request');
    assert.ok(prompt);
    assert.deepEqual(prompt.input.questions.map((question: { options: string[] }) => question.options.length), [6, 2, 2, 0]);
    const budgetIndex = messages.findIndex((message) => message.text === 'token_budget');
    assert.equal(messages[budgetIndex]?.tokenBudget.used, 100_369);
    assert.equal(messages[budgetIndex]?.tokenBudget.total, 475_000);
    assert.ok(messages.slice(budgetIndex + 1).some((message) => message.kind === 'complete' && message.exitCode === 0));
    if (answerAfterTurn) {
      assert.equal(codexRuntime.permissions.listPending(sessionId).length, 1);
      const failed = reply(prompt.requestId);
      assert.equal(followUps.length, 1);
      assert.match(followUps[0], /Free text/);
      assert.equal(liveUpdates.at(-1)?.context.answerState, 'submitting');
      assert.equal(codexRuntime.permissions.listPending(sessionId).length, 1);
      finishFollowUp(false);
      await failed;
      assert.match(liveUpdates.at(-1)?.context.answerError, /Try submitting again/);
      // The server's draft keeps the notes too, so a reload after the failure restores them.
      assert.deepEqual(liveUpdates.at(-1)?.context.answerDraft, [
        { answer: 'F', notes: 'keep it short' }, { answer: '' }, { answer: 'J' }, { answer: 'Free text' },
      ]);
      assert.equal(codexRuntime.permissions.listPending(sessionId).length, 1);

      const retry = reply(prompt.requestId);
      finishFollowUp('accepted');
      await retry;
      assert.equal(followUps.length, 2);
    } else {
      assert.equal(followUps.length, 0);
    }
    assert.ok(liveUpdates.some((message) => message.kind === 'permission_resolved' && message.requestId === prompt.requestId));
    assert.deepEqual(codexRuntime.permissions.listPending(sessionId), []);

    // The question card shows up with the question and gets the answers when they are sent.
    const card = messages.find((message) => message.kind === 'tool_use' && message.toolName === 'AskUserQuestion');
    assert.equal(card?.toolId, 'call_auq');
    const result = liveUpdates.find((message) => message.kind === 'tool_result' && message.toolId === 'call_auq');
    assert.deepEqual(result?.toolUseResult, {
      answers: { 'First question': 'F', 'Third question': 'J', 'Write your answer': 'Free text' },
      annotations: { 'First question': { notes: 'keep it short' } },
    });
  });
}
