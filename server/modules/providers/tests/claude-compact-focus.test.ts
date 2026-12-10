import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { CLAUDE_PREDEFINED_MODELS } from '@/modules/providers/list/claude/claude-models.provider.js';
import { listClaudeSDKBackgroundWork, queryClaudeSDK } from '@/modules/providers/list/claude/claude-runtime.provider.js';
import { ClaudeSessionsProvider } from '@/modules/providers/list/claude/claude-sessions.provider.js';
import type { AnyRecord, NormalizedMessage, ProviderRuntimeContext } from '@/shared/types.js';

/**
 * A `/compact` is not shown as a user bubble: the compaction row is its
 * record, and the focus of `/compact <focus>` is written on that row, the same
 * way live and after a reload.
 */

const FOCUS = 'keep the API schema';
const DONE = 'Compacted · manual · 335k → 10k tokens · 2m 22s';
const NATIVE_ID = 'native-compact-session';

const at = (seconds: number) => new Date(Date.parse('2026-11-16T07:50:00.000Z') + seconds * 1000).toISOString();

const boundaryRow = (uuid: string, seconds: number, trigger: string) => ({
  type: 'system', subtype: 'compact_boundary', uuid, parentUuid: null, logicalParentUuid: 'a1',
  timestamp: at(seconds), content: 'Conversation compacted', isMeta: false, level: 'info',
  compactMetadata: { trigger, preTokens: 335_402, postTokens: 10_120, durationMs: 142_000 },
});

/**
 * What Claude Code writes for a `/compact` (seen in its transcripts up to
 * 2.1.340), in file order: the boundary and the summary once the compaction is
 * done, then the command with the time it was typed, then its output. The
 * reader orders rows by time, so the command comes before its boundary.
 */
const compactRows = (args: string) => [
  boundaryRow(`b-${args}`, 100, 'manual'),
  {
    type: 'user', uuid: `s-${args}`, parentUuid: `b-${args}`, isCompactSummary: true, isVisibleInTranscriptOnly: true, timestamp: at(99.993),
    message: { role: 'user', content: 'This session is being continued from a previous conversation that ran out of context.' },
  },
  {
    type: 'user', uuid: `m-${args}`, parentUuid: `s-${args}`, isMeta: true, timestamp: at(10),
    message: { role: 'user', content: '<local-command-caveat>The command below was run directly in Claude Code.</local-command-caveat>' },
  },
  {
    type: 'user', uuid: `c-${args}`, parentUuid: `m-${args}`, timestamp: at(10),
    message: { role: 'user', content: `<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args>${args}</command-args>` },
  },
  {
    type: 'user', uuid: `o-${args}`, parentUuid: `c-${args}`, timestamp: at(101),
    message: { role: 'user', content: '<local-command-stdout>Compacted </local-command-stdout>' },
  },
];

const prompt = (uuid: string, seconds: number, text: string) => ({
  type: 'user', uuid, parentUuid: null, timestamp: at(seconds), message: { role: 'user', content: text },
});
const answer = (uuid: string, seconds: number, text: string) => ({
  type: 'assistant', uuid, parentUuid: null, timestamp: at(seconds),
  message: { id: `msg-${uuid}`, role: 'assistant', model: 'claude-opus-5', content: [{ type: 'text', text }] },
});

async function readHistory(rows: AnyRecord[]): Promise<NormalizedMessage[]> {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'claude-compact-focus-'));
  const previousDatabasePath = process.env.DATABASE_PATH;
  const transcriptPath = path.join(tempRoot, `${NATIVE_ID}.jsonl`);
  await writeFile(transcriptPath, `${rows.map((row) => JSON.stringify({ sessionId: NATIVE_ID, ...row })).join('\n')}\n`, 'utf8');

  closeConnection();
  process.env.DATABASE_PATH = path.join(tempRoot, 'auth.db');
  await initializeDatabase();
  try {
    const now = new Date().toISOString();
    const sessionId = sessionsDb.createSession(NATIVE_ID, 'claude', tempRoot, 'Compact', now, now, transcriptPath);
    return (await new ClaudeSessionsProvider().fetchHistory(sessionId, { providerSessionId: NATIVE_ID })).messages;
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

const userTexts = (messages: NormalizedMessage[]) => messages
  .filter((message) => message.kind === 'text' && message.role === 'user')
  .map((message) => message.content);
const doneRows = (messages: NormalizedMessage[]) => messages.filter((message) => message.compact?.phase === 'done');

test('history drops the /compact <focus> row and writes its focus on the boundary it produced', { concurrency: false }, async () => {
  const history = await readHistory([
    prompt('u1', 0, 'Explain the parser'),
    answer('a1', 5, 'It reads tokens.'),
    ...compactRows(FOCUS),
  ]);

  assert.deepEqual(userTexts(history), ['Explain the parser']);
  const [row, ...more] = doneRows(history);
  assert.equal(more.length, 0);
  assert.equal(row.content, `${DONE} · focus: ${FOCUS}`);
  assert.deepEqual({ ...row.compact }, {
    phase: 'done', trigger: 'manual', preTokens: 335_402, postTokens: 10_120, durationMs: 142_000, focus: FOCUS,
  });
  // The summary still folds into the row as before.
  assert.ok(history.some((message) => message.isCompactSummary));
});

test('history drops a plain /compact row and leaves its boundary as it was', { concurrency: false }, async () => {
  const history = await readHistory([
    prompt('u1', 0, 'Explain the parser'),
    answer('a1', 5, 'It reads tokens.'),
    ...compactRows(''),
  ]);

  assert.deepEqual(userTexts(history), ['Explain the parser']);
  const [row] = doneRows(history);
  assert.equal(row.content, DONE);
  assert.equal(row.compact?.focus, undefined);
});

test('a /compact <focus> that produced no boundary gives its focus to no later one', { concurrency: false }, async () => {
  const history = await readHistory([
    prompt('u1', 0, 'Explain the parser'),
    {
      type: 'user', uuid: 'c-failed', parentUuid: 'u1', timestamp: at(10),
      message: { role: 'user', content: `<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args>${FOCUS}</command-args>` },
    },
    prompt('u2', 300, 'Go on'),
    boundaryRow('b-auto', 400, 'auto'),
  ]);

  assert.deepEqual(userTexts(history), ['Explain the parser', 'Go on']);
  const [row] = doneRows(history);
  assert.equal(row.compact?.trigger, 'auto');
  assert.equal(row.compact?.focus, undefined);
  assert.equal(row.content, 'Compacted · auto · 335k → 10k tokens · 2m 22s');
});

// ─── Live ───────────────────────────────────────────────────────────────────

type Scripted = { emit: (message: AnyRecord) => void; end: () => void; prompts: () => number };

/** A stand-in for the SDK query: yields what the test emits. */
function createScriptedQuery(): { createQuery: NonNullable<ProviderRuntimeContext['createQuery']>; script: Scripted } {
  const queue: Array<AnyRecord | null> = [];
  let wake: (() => void) | null = null;
  let prompts = 0;
  const script: Scripted = {
    emit: (message) => { queue.push(message); wake?.(); },
    end: () => { queue.push(null); wake?.(); },
    prompts: () => prompts,
  };
  const createQuery: NonNullable<ProviderRuntimeContext['createQuery']> = ({ prompt: input }) => {
    void (async () => {
      for await (const _message of input) { prompts += 1; }
    })();
    const iterator = (async function* () {
      for (;;) {
        if (queue.length === 0) {
          await new Promise<void>((resolve) => { wake = resolve; });
          wake = null;
          continue;
        }
        const next = queue.shift();
        if (!next) return;
        yield next;
      }
    })();
    return Object.assign(iterator, { interrupt: async () => {}, stopTask: async () => {} });
  };
  return { createQuery, script };
}

function createContext(): Omit<ProviderRuntimeContext, 'createQuery'> {
  const sessions = new ClaudeSessionsProvider({ getLiveRunStartTime: () => null });
  return {
    resolveProviderSessionId: () => null,
    resolveResumeModel: async () => undefined,
    getProviderModels: async () => CLAUDE_PREDEFINED_MODELS as never,
    normalizeMessage: (raw, sessionId) => sessions.normalizeMessage(raw, sessionId),
    isProviderInstalled: async () => true,
  };
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !condition(); attempt += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 25); });
  }
  assert.ok(condition(), 'condition never became true');
}

const init = () => ({ type: 'system', subtype: 'init', session_id: NATIVE_ID });
const result = () => ({ type: 'result', subtype: 'success', session_id: NATIVE_ID, result: '', duration_ms: 1, num_turns: 1 });
const compacting = () => ({ type: 'system', subtype: 'status', status: 'compacting', session_id: NATIVE_ID });
const boundary = (uuid: string) => ({
  type: 'system', subtype: 'compact_boundary', uuid, session_id: NATIVE_ID,
  compact_metadata: { trigger: 'manual', pre_tokens: 335_402, post_tokens: 10_120, duration_ms: 142_000 },
});
/** The command row, in case the stream ever sends it as a message of its own. */
const commandEcho = (args: string) => ({
  type: 'user', session_id: NATIVE_ID, parent_tool_use_id: null,
  message: { role: 'user', content: `<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args>${args}</command-args>` },
});

test('a live /compact <focus> run shows no command row and writes the focus on its boundary, as history does', async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'claude-compact-focus-live-'));
  const { createQuery, script } = createScriptedQuery();
  const sent: NormalizedMessage[] = [];
  const writer = { send: (message: NormalizedMessage) => { sent.push(message); }, userId: null };
  try {
    const run = queryClaudeSDK(`/compact ${FOCUS}`, { sessionId: 'app-compact-live', cwd }, writer as never, { ...createContext(), createQuery });
    script.emit(init());
    script.emit(commandEcho(FOCUS));
    script.emit(compacting());
    script.emit(boundary('b-live'));
    script.emit(result());
    await waitFor(() => sent.some((message) => message.kind === 'complete'));
    script.end();
    await run;

    assert.deepEqual(userTexts(sent), []);
    const rows = sent.filter((message) => message.compact);
    // The running row is untouched; the boundary carries the focus.
    assert.deepEqual(rows.map((row) => row.content), ['Compacting conversation…', `${DONE} · focus: ${FOCUS}`]);
    assert.equal(rows[1].compact?.focus, FOCUS);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('a /compact <focus> pushed into a process held for background work writes its focus on the boundary too', async () => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'claude-compact-focus-held-'));
  const sessionId = 'app-compact-held';
  const { createQuery, script } = createScriptedQuery();
  const sent: NormalizedMessage[] = [];
  const writer = { send: (message: NormalizedMessage) => { sent.push(message); }, userId: null };
  const context = createContext();
  try {
    // A first turn leaves a background agent running, so its process is held.
    const firstRun = queryClaudeSDK('start an agent', { sessionId, cwd }, writer as never, { ...context, createQuery });
    script.emit(init());
    script.emit({
      type: 'assistant', session_id: NATIVE_ID, parent_tool_use_id: null,
      message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_agent', name: 'Agent', input: { prompt: 'sleep 90', run_in_background: true } }] },
    });
    script.emit({ type: 'system', subtype: 'task_started', session_id: NATIVE_ID, task_id: 'a1', tool_use_id: 'toolu_agent', description: 'Task a1', task_type: 'local_agent' });
    script.emit({
      type: 'user', session_id: NATIVE_ID, parent_tool_use_id: null,
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_agent', content: 'Async agent launched successfully.' }] },
      tool_use_result: { status: 'async_launched', agentId: 'a1' },
    });
    script.emit(result());
    await waitFor(() => sent.some((message) => message.kind === 'complete'));
    assert.ok(listClaudeSDKBackgroundWork().some((entry) => entry.sessionId === sessionId), 'the process is held for the agent');

    // The `/compact` is pushed into that process instead of starting its own.
    const compactRun = queryClaudeSDK(`/compact ${FOCUS}`, { sessionId, cwd }, writer as never, {
      ...context,
      createQuery: () => { throw new Error('the held process takes this turn'); },
    });
    await waitFor(() => script.prompts() === 2);
    script.emit(boundary('b-held'));
    script.emit(result());
    await compactRun;

    const [row] = sent.filter((message) => message.compact?.phase === 'done');
    assert.equal(row.content, `${DONE} · focus: ${FOCUS}`);

    script.emit({ type: 'system', subtype: 'task_notification', session_id: NATIVE_ID, task_id: 'a1', tool_use_id: 'toolu_agent', status: 'completed', summary: 'done', output_file: '' });
    script.emit(result());
    script.end();
    await firstRun;
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
