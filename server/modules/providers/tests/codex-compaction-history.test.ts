import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { buildCompactFocusMessage, createCodexCompactionRows } from '@/modules/providers/list/codex/codex-compaction.js';
import { CodexSessionsProvider } from '@/modules/providers/list/codex/codex-sessions.provider.js';
import { providerTokenUsageService } from '@/modules/providers/services/provider-token-usage.service.js';
import type { AnyRecord, NormalizedMessage } from '@/shared/types.js';

/**
 * The Codex history reader turns the compactions a rollout records into the
 * same rows the live run shows (see codex-compaction.ts). The fixture is a
 * real Codex 0.175 rollout with one `/compact`, trimmed and with its ids and
 * paths replaced; the other rollouts are built in its shape.
 */

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'codex-compact-rollout.jsonl');
const THREAD = 'codex-compact-thread';
const FOCUS = 'keep the API schema';

/** Indexes `rollout` as a Codex session in a throwaway database and runs `body` against it. */
async function withSession(rollout: string, body: (sessionId: string, rolloutPath: string) => Promise<void>): Promise<void> {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'codex-compaction-history-'));
  const previousDatabasePath = process.env.DATABASE_PATH;
  const rolloutPath = path.join(tempRoot, `rollout-${THREAD}.jsonl`);
  await writeFile(rolloutPath, rollout, 'utf8');

  closeConnection();
  process.env.DATABASE_PATH = path.join(tempRoot, 'auth.db');
  await initializeDatabase();
  try {
    const now = new Date().toISOString();
    const sessionId = sessionsDb.createSession(THREAD, 'codex', tempRoot, 'Compact', now, now, rolloutPath);
    await body(sessionId, rolloutPath);
  } finally {
    closeConnection();
    if (previousDatabasePath === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = previousDatabasePath;
    }
    await rm(tempRoot, { recursive: true, force: true });
  }
}

async function readHistory(rollout: string): Promise<NormalizedMessage[]> {
  let messages: NormalizedMessage[] = [];
  await withSession(rollout, async (sessionId) => {
    messages = (await new CodexSessionsProvider().fetchHistory(sessionId)).messages;
  });
  return messages;
}

/** Rollout rows in the probe's shape, one second apart. */
function rollout() {
  const lines: AnyRecord[] = [{ type: 'session_meta', payload: { id: THREAD, cwd: '/workspace/probe' } }];
  let clock = Date.parse('2026-12-10T01:00:00.000Z');
  let turn = '';
  const add = (type: string, payload: AnyRecord) => {
    clock += 1000;
    lines.push({ timestamp: new Date(clock).toISOString(), type, payload });
  };
  const event = (payload: AnyRecord) => add('event_msg', payload);

  const builder = {
    turn(turnId: string) {
      turn = turnId;
      event({ type: 'task_started', turn_id: turnId });
      return builder;
    },
    user(text: string) {
      event({ type: 'item_completed', turn_id: turn, item: { type: 'UserMessage', id: `user-${clock}`, content: [{ type: 'text', text, text_elements: [] }] } });
      return builder;
    },
    reply(text: string) {
      add('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
      return builder;
    },
    tokens(total: number) {
      event({ type: 'token_count', info: { last_token_usage: { input_tokens: total, output_tokens: 0, total_tokens: total }, model_context_window: 258_400 } });
      return builder;
    },
    /** What Codex writes for one compaction: the summary, the new usage, then the item. */
    compaction(itemId: string, tokensAfter: number, durationMs: number) {
      const startedAtMs = clock + 1;
      add('compacted', { message: '', replacement_history: [] });
      builder.tokens(tokensAfter);
      event({ type: 'item_completed', turn_id: turn, item: { type: 'ContextCompaction', id: itemId }, started_at_ms: startedAtMs, completed_at_ms: startedAtMs + durationMs });
      return builder;
    },
    call(name: string, callId: string, input: AnyRecord, output: string) {
      add('response_item', { type: 'function_call', name, call_id: callId, arguments: JSON.stringify(input) });
      add('response_item', { type: 'function_call_output', call_id: callId, output });
      return builder;
    },
    row(type: string, payload: AnyRecord) {
      add(type, payload);
      return builder;
    },
    done() {
      event({ type: 'task_complete', turn_id: turn });
      return builder;
    },
    text() {
      return `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`;
    },
  };
  return builder;
}

const compactionRows = (messages: NormalizedMessage[]) => messages.filter((message) => message.compact);
const userTexts = (messages: NormalizedMessage[]) => messages
  .filter((message) => message.kind === 'text' && message.role === 'user')
  .map((message) => message.content);
const replyTexts = (messages: NormalizedMessage[]) => messages
  .filter((message) => message.kind === 'text' && message.role === 'assistant' && !message.compact)
  .map((message) => message.content);

test('the probe rollout\'s /compact reads back as the row the live run showed', { concurrency: false }, async (t) => {
  const recorded = await readFile(FIXTURE, 'utf8');

  await withSession(recorded, async (sessionId, rolloutPath) => {
    const history = (await new CodexSessionsProvider().fetchHistory(sessionId)).messages;

    // No `/compact` bubble: the compaction turn holds no user message.
    assert.deepEqual(userTexts(history), [
      'Test only. Reply with the single word: pong. Do not run commands.',
      'Test only. Count from 1 to 40, one number per line. Do not run commands.',
    ]);
    const [row, ...more] = compactionRows(history);
    assert.equal(more.length, 0);
    assert.equal(row.id, 'item-compaction');
    assert.equal(row.kind, 'text');
    assert.equal(row.role, 'assistant');
    // Before: the last token_count before the compaction turn; after: the one
    // inside it, written before the completion line; duration from its outer fields.
    assert.deepEqual(
      { ...row.compact },
      { phase: 'done', trigger: 'manual', preTokens: 22_823, postTokens: 25_618, durationMs: 1_636 },
    );
    assert.equal(row.content, 'Compacted · manual · 23k → 26k tokens · 2s');
    // Between the turn it compacted and the next one.
    const order = history.map((message) => message.content ?? message.summary);
    assert.ok(order.indexOf('pong') < order.indexOf(row.content));
    assert.ok(order.indexOf(row.content) < order.indexOf('Test only. Count from 1 to 40, one number per line. Do not run commands.'));

    // The live run, as the probe drove it: `/compact` was sent with the rollout
    // ending at the first turn, so the usage it reads from there is what the
    // context held; the compaction's own notifications carry the rest.
    const lines = recorded.split('\n');
    await writeFile(rolloutPath, `${lines.slice(0, lines.findIndex((line) => line.includes('"turn-compact"'))).join('\n')}\n`, 'utf8');
    const readUsage = providerTokenUsageService.getCodexThreadUsage.bind(providerTokenUsageService);
    let usageRead: Promise<unknown> | undefined;
    t.mock.method(providerTokenUsageService, 'getCodexThreadUsage', (threadId: string, appSessionId?: string) => {
      usageRead = readUsage(threadId, appSessionId);
      return usageRead;
    });
    const sent: NormalizedMessage[] = [];
    const live = createCodexCompactionRows({ sessionId, threadId: THREAD, send: (message) => sent.push(message) });
    live.startManual();
    await usageRead;
    live.itemStarted('item-compaction', 1_796_866_959_871, true);
    live.updateUsage({ last_token_usage: { input_tokens: 0, output_tokens: 0, total_tokens: 25_618 }, model_context_window: 258_400 });
    live.itemCompleted(1_796_866_961_507);

    const liveRow = compactionRows(sent).at(-1);
    assert.equal(liveRow?.compact?.phase, 'done');
    assert.equal(liveRow?.content, row.content, 'the chat drops the live row once history has the same text in the same turn');
  });
});

test('a /compact turn is manual and a compaction inside a prompted turn is auto, each with its own tokens', { concurrency: false }, async () => {
  const history = await readHistory(rollout()
    .turn('t1').user('First prompt').reply('First answer').tokens(22_823).done()
    .turn('t2').compaction('c-manual', 25_618, 1_636).done()
    .turn('t3').user('Long task').tokens(440_000).reply('Working').tokens(450_746)
    .compaction('c-auto', 42_660, 90_800)
    .reply('Done after compacting').tokens(43_100).done()
    .text());

  const rows = compactionRows(history);
  assert.deepEqual(rows.map((row) => row.id), ['c-manual', 'c-auto']);
  assert.deepEqual(
    rows.map(({ compact }) => [compact?.trigger, compact?.preTokens, compact?.postTokens, compact?.durationMs]),
    [['manual', 22_823, 25_618, 1_636], ['auto', 450_746, 42_660, 90_800]],
  );
  assert.deepEqual(rows.map((row) => row.content), [
    'Compacted · manual · 23k → 26k tokens · 2s',
    'Compacted · auto · 451k → 43k tokens · 1m 31s',
  ]);
  assert.deepEqual(replyTexts(history), ['First answer', 'Working', 'Done after compacting']);
});

test('a /compact <focus> message and its reply are hidden, and the focus goes on the row', { concurrency: false }, async () => {
  const history = await readHistory(rollout()
    .turn('t1').user('First prompt').reply('First answer').tokens(20_000).done()
    .turn('t2').user(buildCompactFocusMessage(FOCUS)).reply('OK').tokens(20_100).done()
    .turn('t3').compaction('c-focus', 9_000, 2_000).done()
    .text());

  assert.deepEqual(userTexts(history), ['First prompt']);
  assert.deepEqual(replyTexts(history), ['First answer']);
  const [row] = compactionRows(history);
  assert.equal(row.compact?.trigger, 'manual');
  assert.equal(row.compact?.focus, FOCUS);
  assert.equal(row.compact?.preTokens, 20_100);
  assert.equal(row.content, `Compacted · manual · 20k → 9k tokens · 2s · focus: ${FOCUS}`);
});

test('only the message and reply text of the focus turn are hidden: its commands and questions stay', { concurrency: false }, async () => {
  const answer = `<send_user_message_question_reply>\n${JSON.stringify([{
    question: 'Which schema?', questionItemId: JSON.stringify(['request_user_input_async', 'call_question', 0]), answer: 'v2',
  }])}\n</send_user_message_question_reply>`;
  const history = await readHistory(rollout()
    .turn('t1').user('First prompt').reply('First answer').tokens(20_000).done()
    .turn('t2').user(buildCompactFocusMessage(FOCUS))
    .call('shell_command', 'call_ls', { command: 'ls' }, 'README.md')
    .call('request_user_input_async', 'call_question', { questions: [{ title: 'Which schema?', options: ['v1', 'v2'] }] }, '{"accepted":true}')
    .user(answer)
    .reply('OK').tokens(20_400).done()
    .turn('t3').compaction('c-focus', 9_000, 2_000).done()
    .text());

  assert.deepEqual(userTexts(history), ['First prompt']);
  assert.deepEqual(replyTexts(history), ['First answer']);
  const command = history.find((message) => message.kind === 'tool_use' && message.toolName === 'Bash');
  assert.equal(command?.toolResult?.content, 'README.md');
  const card = history.find((message) => message.kind === 'tool_use' && message.toolName === 'AskUserQuestion');
  assert.deepEqual((card?.toolInput as AnyRecord | undefined)?.answers, { 'Which schema?': 'v2' });
  assert.equal(compactionRows(history)[0].compact?.focus, FOCUS);
});

test('a tagged message whose turn is not followed by a compaction stays as it is', { concurrency: false }, async () => {
  const tagged = buildCompactFocusMessage(FOCUS);
  const history = await readHistory(rollout()
    // A focus turn stopped before its compaction, then an ordinary turn.
    .turn('t1').user(tagged).reply('OK').done()
    .row('event_msg', { type: 'turn_aborted', turn_id: 't1', reason: 'interrupted' })
    .turn('t2').user('Next prompt').reply('Next answer').done()
    // A tag pasted into the last message of the session.
    .turn('t3').user(`Explain ${tagged}`).reply('It is a template.').done()
    .text());

  assert.deepEqual(userTexts(history), [tagged, 'Next prompt', `Explain ${tagged}`]);
  assert.deepEqual(replyTexts(history), ['OK', 'Next answer', 'It is a template.']);
  assert.equal(compactionRows(history).length, 0);
  assert.ok(history.some((message) => message.summary === 'Turn interrupted'));
});

test('a focus turn that did not complete gives its message and focus to no compaction after it', { concurrency: false }, async () => {
  const tagged = buildCompactFocusMessage(FOCUS);
  const endings: Record<string, (builder: ReturnType<typeof rollout>) => unknown> = {
    // Stop during the focus turn of `/compact X`.
    interrupted: (builder) => builder.row('event_msg', { type: 'turn_aborted', turn_id: 't2', reason: 'interrupted' }),
    failed: (builder) => builder.row('event_msg', { type: 'error', message: 'stream disconnected' }).done(),
    'never ended': () => {},
  };
  for (const [ending, end] of Object.entries(endings)) {
    const builder = rollout()
      .turn('t1').user('First prompt').reply('First answer').tokens(20_000).done()
      .turn('t2').user(tagged).reply('OK');
    end(builder);
    // Then a plain `/compact`, right after.
    builder.turn('t3').compaction('c-plain', 9_000, 2_000).done();
    const history = await readHistory(builder.text());

    assert.deepEqual(userTexts(history), ['First prompt', tagged], ending);
    assert.deepEqual(replyTexts(history), ['First answer', 'OK'], ending);
    const [row] = compactionRows(history);
    assert.equal(row.compact?.focus, undefined, ending);
    assert.equal(row.content, 'Compacted · manual · 20k → 9k tokens · 2s', ending);
  }
});

test('the old context_compacted event still reads as its status note', { concurrency: false }, async () => {
  const history = await readHistory(rollout()
    .turn('t1').user('First prompt').reply('First answer').done()
    .row('event_msg', { type: 'context_compacted' })
    .text());

  const note = history.find((message) => message.kind === 'task_notification');
  assert.equal(note?.summary, 'Context compacted');
  assert.equal(compactionRows(history).length, 0);
});
