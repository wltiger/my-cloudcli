import { randomUUID } from 'node:crypto';

import type { AnyRecord, CodexAppServerConnection, CodexInputAdmission, NormalizedMessage, ProviderPermissionDecision, ProviderRuntimeWriter } from '@/shared/types.js';
import { AppError, createNormalizedMessage, readObjectRecord } from '@/shared/utils.js';

import { withAppServer } from './codex-app-server.client.js';
import {
  buildCompactFocusMessage,
  CODEX_COMPACT_SHARED_THREAD,
  COMPACTION_CANCELLED,
  createCodexCompactionRows,
} from './codex-compaction.js';
import type { CodexCompactCommand } from './codex-compaction.js';
import { subscribeSharedCodexThread } from './codex-daemon.client.js';
import { readCodexProposedPlan } from './codex-sessions.provider.js';

type CodexQuestion = {
  question: string;
  /** Async: the reply's `questionItemId`. Sync: the answer map's key. */
  id: string;
  header?: string;
  options: { label: string; description?: string }[];
  custom?: false;
  /** A password or key: masked in the panel and shown as `***` on the card. */
  secret?: true;
};

type PendingQuestions = {
  sessionId: string;
  userId: ProviderRuntimeWriter['userId'];
  publish: (event: NormalizedMessage) => void;
  questions: CodexQuestion[];
  /** The tool call id, which is also the id of the question card. */
  toolId: string;
  /** Async questions are answered by a message; sync ones by replying to Codex's request. */
  followUp?: (text: string) => Promise<CodexInputAdmission | false>;
  respond?: (result: unknown) => void;
  answerState?: 'submitting' | 'uncertain';
  answerError?: string;
  answerDraft?: { answer: string; notes?: string }[];
  /** The sleep Codex started after asking (not shown yet; kept for a future countdown). */
  wait?: { startedAt: number; durationMs: number };
};

const pendingQuestions = new Map<string, PendingQuestions>();
const activeReplies = new Map<string, (input: AnyRecord[], clientUserMessageId?: string, onUncertain?: () => void) => Promise<boolean>>();
/** Sessions running a `/compact`: a message sent meanwhile waits in the queue. */
const compactingSessions = new Set<string>();

/** Codex's own spelling of notes added to a picked option (its TUI sends the same). */
const NOTE_PREFIX = 'user_note: ';
const SKIPPED_ANSWER = '(skipped)';
const SYNC_QUESTION_FEATURE = 'features.default_mode_request_user_input';

/**
 * Fallback when the Codex CLI no longer has the sync question feature: the
 * model is told to wait for answers to its async questions instead.
 */
const WAIT_FOR_ANSWERS_RULE = [
  'Every question you ask the user is required, even one you would otherwise treat as optional.',
  'After asking with `request_user_input_async`, keep doing work that does not depend on the answer, but never do dependent work on an assumption; elapsed time is not an answer.',
  'When no independent work is left, call `sleep` with `duration_ms: 43200000` (the maximum); a reply ends the sleep early. If the sleep ends without a reply, sleep again. Do not end your turn while a question is unanswered.',
  `An answer may end with a \`${NOTE_PREFIX}...\` line: context the user added to the picked option; follow it. An answer of \`${SKIPPED_ANSWER}\` is not a decision: list the skipped questions in your reply, each with the option you would pick, then end your turn and wait for the user's reply.`,
].join('\n');

function questionEvent(requestId: string, pending: PendingQuestions) {
  return createNormalizedMessage({
    kind: 'permission_request',
    provider: 'codex',
    sessionId: pending.sessionId,
    requestId,
    toolName: 'AskUserQuestion',
    input: { questions: pending.questions.map(({ question, header, options, custom, secret }) => ({ question, header, options, custom, secret })) },
    context: pending.respond ? { answerFormat: 'codex-sync' } : {
      answerFormat: 'codex-async', answerState: pending.answerState, answerError: pending.answerError, answerDraft: pending.answerDraft, wait: pending.wait,
    },
  });
}

/** The question card in the chat, shown as soon as Codex asks. */
function questionCard(pending: PendingQuestions) {
  return createNormalizedMessage({
    id: pending.toolId,
    kind: 'tool_use',
    provider: 'codex',
    sessionId: pending.sessionId,
    toolName: 'AskUserQuestion',
    toolId: pending.toolId,
    toolInput: { questions: pending.questions.map(({ question, header, options }) => ({ question, header, options, multiSelect: false })) },
  });
}

function readQuestions(item: AnyRecord): CodexQuestion[] {
  if (item.type !== 'agentMessage' || item.delivery !== 'async' || !Array.isArray(item.questions) || typeof item.id !== 'string') {
    return [];
  }
  return item.questions.flatMap((value: unknown, index: number) => {
    const question = readObjectRecord(value);
    if (typeof question?.title !== 'string' || !question.title.trim()) return [];

    // Codex addresses each question by its tool-call id and position in the group.
    return [{
      question: question.title,
      id: JSON.stringify(['request_user_input_async', item.id, index]),
      options: Array.isArray(question.options)
        ? question.options.filter((label: unknown): label is string => typeof label === 'string').map((label: string) => ({ label }))
        : [],
    }];
  });
}

/** Reads `item/tool/requestUserInput` questions (Default mode with the sync question feature). */
function readSyncQuestions(params: AnyRecord): CodexQuestion[] {
  if (!Array.isArray(params.questions)) return [];
  return params.questions.flatMap((value: unknown) => {
    const question = readObjectRecord(value);
    if (typeof question?.id !== 'string' || typeof question.question !== 'string') return [];
    return [{
      question: question.question,
      id: question.id,
      header: typeof question.header === 'string' ? question.header : undefined,
      options: Array.isArray(question.options)
        ? question.options.flatMap((option: unknown) => {
          const record = readObjectRecord(option);
          return typeof record?.label === 'string'
            ? [{ label: record.label, description: typeof record.description === 'string' ? record.description : undefined }]
            : [];
        })
        : [],
      ...(question.isOther === false ? { custom: false as const } : {}),
      ...(question.isSecret === true ? { secret: true as const } : {}),
    }];
  });
}

/** Whether this Codex CLI still offers sync questions in Default mode. */
async function hasSyncQuestions(call: CodexAppServerConnection['call']): Promise<boolean> {
  try {
    const result = readObjectRecord(await call('experimentalFeature/list', { limit: 500 }));
    const feature = Array.isArray(result?.data)
      ? result.data.find((entry: AnyRecord) => entry?.name === SYNC_QUESTION_FEATURE.slice('features.'.length))
      : undefined;
    return Boolean(feature) && feature.stage !== 'removed';
  } catch {
    return false;
  }
}

/**
 * One question's answer: the picked labels (and any typed answer) as the panel
 * sent them, plus the notes the user added to it.
 */
function readAnswer(decision: ProviderPermissionDecision, question: string, index: number) {
  const input = readObjectRecord(decision.updatedInput);
  const labels = Array.isArray(input?.answers?.[index])
    ? input.answers[index].filter((label: unknown): label is string => typeof label === 'string' && label.trim() !== '')
    : [];
  const notes = readObjectRecord(readObjectRecord(input?.annotations)?.[question])?.notes;
  return { labels, notes: typeof notes === 'string' && notes.trim() ? notes.trim() : undefined };
}

function toRuntimeItem(item: AnyRecord): AnyRecord | null {
  switch (item.type) {
    case 'agentMessage':
      return { id: item.id, type: 'agent_message', text: item.text };
    case 'reasoning':
      return { id: item.id, type: 'reasoning', text: item.summary?.join('\n') };
    case 'commandExecution':
      return { ...item, type: 'command_execution', aggregated_output: item.aggregatedOutput, exit_code: item.exitCode, status: item.status === 'inProgress' ? 'in_progress' : item.status };
    case 'fileChange':
      return { ...item, type: 'file_change', changes: item.changes?.map((change: AnyRecord) => ({ ...change, kind: change.kind?.type ?? change.kind })) };
    case 'mcpToolCall':
      return { ...item, type: 'mcp_tool_call', status: item.status === 'inProgress' ? 'in_progress' : item.status };
    case 'webSearch':
      return { ...item, type: 'web_search' };
    case 'plan':
      return { id: item.id, type: 'agent_message', text: item.text };
    default:
      return null;
  }
}

/** Used by the Codex runtime to stream browser turns and accept async answers on the same App Server connection. */
export const codexInteractive = {
  async run(options: {
    sessionId: string;
    threadId: string | null;
    cwd: string;
    model?: string;
    effort?: string;
    sandbox?: string;
    approvalPolicy?: string;
    input: AnyRecord[];
    signal: AbortSignal;
    writer: ProviderRuntimeWriter;
    followUp: PendingQuestions['followUp'];
    publishQuestion?: PendingQuestions['publish'];
    onEvent: (event: AnyRecord) => void;
    shared?: CodexAppServerConnection;
    /** A `/compact`: the run compacts the thread instead of sending `input`. */
    compact?: CodexCompactCommand | null;
  }): Promise<void> {
    const { sessionId, signal, writer, followUp, onEvent, compact } = options;
    // A compaction would interrupt the turn the Codex TUI may be running.
    if (compact && options.shared) throw new AppError(CODEX_COMPACT_SHARED_THREAD, { code: 'CODEX_COMPACT_REFUSED', statusCode: 409 });
    const publish = options.publishQuestion ?? ((event) => writer.send(event));
    const addedRequests: string[] = [];
    if (compact) compactingSessions.add(sessionId);
    try {
      const run = async ({ call, onNotification, onExit, onRequest }: CodexAppServerConnection) => {
        const shared = options.shared;
        // Sync questions make Codex wait for the answer like Claude does; without
        // the feature, a prompt rule asks the model to wait instead.
        const params = {
          cwd: options.cwd,
          model: options.model,
          sandbox: options.sandbox,
          approvalPolicy: options.approvalPolicy,
          ...(shared ? {} : await hasSyncQuestions(call)
            ? { config: { [SYNC_QUESTION_FEATURE]: true } }
            : { developerInstructions: WAIT_FOR_ANSWERS_RULE }),
        };
        const response = shared ? null : await (options.threadId
          ? call('thread/resume', { ...params, threadId: options.threadId, excludeTurns: true })
          : call('thread/start', params));
        const threadId = shared ? options.threadId : readObjectRecord(response)?.thread?.id;
        if (typeof threadId !== 'string') throw new Error('Codex did not return a thread ID.');
        onEvent({ type: 'thread.started', thread_id: threadId });

        let turnId: string | undefined;
        let queuedSubmissionId: string | undefined;
        let inputAccepted = false;
        const acceptInput = () => {
          if (inputAccepted || signal.aborted) return;
          inputAccepted = true;
          onEvent({ type: 'input.accepted' });
        };
        const clientUserMessageId = shared ? randomUUID() : undefined;
        let contextUsage: AnyRecord | undefined;
        const compactions = createCodexCompactionRows({ sessionId, threadId, send: (message) => writer.send(message) });
        // A `/compact` run's turns: the one carrying the focus, if any, then the compaction's own.
        let compactTurn: 'focus' | 'compaction' | undefined = compact ? (compact.focus ? 'focus' : 'compaction') : undefined;
        const commands = new Map<string, AnyRecord>();
        const steerReceipts = new Map<string, () => void>();
        // Async questions asked since the last other work, and the sleep that waits for them.
        let questionsBeforeSleep: string[] = [];
        let waitingSleep: { id: unknown; requestIds: string[] } | undefined;
        const cancelQueuedTurn = async (submissionId: string) => {
          const removed = readObjectRecord(await call('thread/queue/delete', { threadId, queuedSubmissionId: submissionId }));
          if (removed?.deleted !== false) return;
          // It may have started before the queue acknowledgement arrived.
          // Only interrupt a turn that carries this browser's submission id.
          const result = readObjectRecord(await call('thread/turns/list', { threadId, limit: 1, sortDirection: 'desc', itemsView: 'full' }));
          const active = result?.data?.[0];
          if (active?.status === 'inProgress' && active.items?.some((item: AnyRecord) => item.type === 'userMessage' && item.clientId === clientUserMessageId)) {
            await call('turn/interrupt', { threadId, turnId: active.id });
          }
        };
        const sendReply = async (input: AnyRecord[], messageId?: string, onUncertain?: () => void) => {
          if (!turnId) return false;
          if (messageId && onUncertain) steerReceipts.set(messageId, onUncertain);
          try {
            await call('turn/steer', { threadId, expectedTurnId: turnId, input, clientUserMessageId: messageId });
          } catch (error) {
            if (messageId && !(error instanceof AppError && error.code === 'CODEX_RPC_UNCONFIRMED')) steerReceipts.delete(messageId);
            throw error;
          }
          return true;
        };

        await new Promise<void>((resolve, reject) => {
          let settled = false;
          const removeExit = onExit((reason) => {
            if (!signal.aborted) for (const notify of steerReceipts.values()) notify();
            if (shared && inputAccepted) {
              onEvent({ type: 'input.handed_off' });
              finish();
            } else if (!inputAccepted && !signal.aborted) {
              onEvent({ type: 'input.uncertain' });
              finish(new AppError(reason, { code: 'CODEX_RPC_UNCONFIRMED' }));
            } else {
              finish(new Error(reason));
            }
          });
          const removeRequest = onRequest?.((method, value, respond) => {
            const request = readObjectRecord(value);
            if (method !== 'item/tool/requestUserInput' || request?.threadId !== threadId || typeof request.itemId !== 'string') return false;
            const questions = readSyncQuestions(request);
            if (questions.length === 0) return false;
            const requestId = randomUUID();
            // A sync question lives within this run, so its updates go through the run's
            // writer, which a reconnecting tab replays together with the question.
            const pending: PendingQuestions = {
              sessionId, userId: writer.userId, publish: (event) => writer.send(event), questions, toolId: request.itemId, respond,
            };
            addedRequests.push(requestId);
            pendingQuestions.set(requestId, pending);
            writer.send(questionCard(pending));
            writer.send(questionEvent(requestId, pending));
            return true;
          });
          const removeNotification = onNotification((method, value) => {
            const event = readObjectRecord(value);
            if (event?.threadId !== threadId) return;
            if (shared) {
              // Native Queue is atomic. Watch for the submission's user item
              // instead of claiming the terminal's previous or next turn.
              if (!turnId && method === 'item/started' && event.item?.type === 'userMessage' && event.item.clientId === clientUserMessageId) {
                turnId = event.turnId;
                acceptInput();
                onEvent({ type: 'turn.started' });
              }
              if (!turnId || (event.turnId ?? event.turn?.id) !== turnId) return;
            }
            if (method === 'turn/started') {
              turnId = event.turn?.id;
              acceptInput();
              onEvent({ type: 'turn.started' });
            } else if (method === 'thread/tokenUsage/updated') {
              const snapshot = event.tokenUsage;
              if (snapshot?.last) {
                contextUsage = {
                  model_context_window: snapshot.modelContextWindow,
                  last_token_usage: {
                    input_tokens: snapshot.last.inputTokens,
                    output_tokens: snapshot.last.outputTokens,
                    total_tokens: snapshot.last.totalTokens,
                  },
                };
                compactions.updateUsage(contextUsage);
              }
            } else if (method === 'turn/plan/updated') {
              onEvent({ type: 'item.updated', item: { id: `plan-${event.turnId}`, type: 'todo_list', items: event.plan?.map((step: AnyRecord) => ({ text: step.step, completed: step.status === 'completed' })) } });
            } else if (method === 'item/commandExecution/outputDelta') {
              const command = commands.get(event.itemId);
              if (command && typeof event.delta === 'string') {
                command.aggregated_output = (command.aggregated_output ?? '') + event.delta;
                onEvent({ type: 'item.updated', item: command });
              }
            } else if (method === 'item/started' || method === 'item/completed') {
              const item = readObjectRecord(event.item);
              if (!item) return;
              if (method === 'item/started' && item.type === 'userMessage' && typeof item.clientId === 'string' && item.clientId !== clientUserMessageId) {
                steerReceipts.delete(item.clientId);
                onEvent({ type: 'steer.delivered', item });
              }
              if (item.type === 'agentMessage' && item.delivery === 'async') {
                if (method !== 'item/completed') return;
                const questions = readQuestions(item);
                if (questions.length > 0) {
                  const requestId = randomUUID();
                  const pending: PendingQuestions = { sessionId, userId: writer.userId, publish, questions, toolId: item.id, followUp };
                  addedRequests.push(requestId);
                  pendingQuestions.set(requestId, pending);
                  questionsBeforeSleep.push(requestId);
                  writer.send(questionCard(pending));
                  writer.send(questionEvent(requestId, pending));
                  return;
                }
              }
              if (item.type === 'sleep') {
                // Only the sleep Codex starts right after asking is its wait for the answer.
                if (method === 'item/started' && questionsBeforeSleep.length > 0 && typeof item.durationMs === 'number') {
                  waitingSleep = { id: item.id, requestIds: questionsBeforeSleep };
                  questionsBeforeSleep = [];
                }
                if (!waitingSleep || item.id !== waitingSleep.id) return;
                for (const requestId of waitingSleep.requestIds) {
                  const pending = pendingQuestions.get(requestId);
                  if (!pending) continue;
                  pending.wait = method === 'item/started' ? { startedAt: Date.now(), durationMs: item.durationMs } : undefined;
                  pending.publish(questionEvent(requestId, pending));
                }
                if (method === 'item/completed') waitingSleep = undefined;
                return;
              }
              // Other work between the question and a sleep means that sleep is not the wait.
              if (method === 'item/started' && item.type !== 'agentMessage' && item.type !== 'reasoning') questionsBeforeSleep = [];
              if (item.type === 'contextCompaction') {
                if (method === 'item/started') compactions.itemStarted(item.id, event.startedAtMs, compactTurn === 'compaction');
                else compactions.itemCompleted(event.completedAtMs);
                return;
              }
              // The reply to the focus message is hidden with it; the compaction row shows the focus.
              // A plan is not a reply: history shows it as a plan card, so it shows here too.
              if (compactTurn === 'focus' && item.type === 'agentMessage' && !readCodexProposedPlan(String(item.text ?? ''))) return;
              const runtimeItem = toRuntimeItem(item);
              if (runtimeItem) {
                if (runtimeItem.type === 'command_execution') {
                  if (method === 'item/started') commands.set(runtimeItem.id, runtimeItem);
                  else commands.delete(runtimeItem.id);
                }
                onEvent({ type: method === 'item/started' ? 'item.started' : 'item.completed', item: runtimeItem });
              }
            } else if (method === 'turn/completed') {
              const error = event.turn?.error;
              const status = event.turn?.status;
              const failure = (error || status === 'failed') ? String(error?.message || 'The Codex turn failed.') : undefined;
              if (compactTurn === 'focus' && status === 'completed' && !failure) {
                // Codex has the focus now; the compaction comes next.
                onEvent({ type: 'turn.completed', contextUsage });
                startCompaction();
                return;
              }
              // Rows still open end with the turn: done when it completed, else cancelled or failed.
              compactions.endAll(failure ?? (status === 'completed' ? undefined : COMPACTION_CANCELLED));
              const endTurn = () => {
                if (settled) return;
                if (compact && failure) {
                  failCompact(failure);
                  return;
                }
                onEvent(error ? { type: 'turn.failed', error } : { type: 'turn.completed', contextUsage });
                finish();
              };
              // A compaction's result row may still wait for the usage it started from; the run ends after it.
              const waiting = compactions.idle();
              if (waiting) void waiting.then(endTurn);
              else endTurn();
            }
          });
          // Never while a turn runs: Codex would interrupt it. The turn this
          // starts is followed as the run's own, Stop included.
          const startCompaction = () => {
            compactTurn = 'compaction';
            call('thread/compact/start', { threadId }).then(acceptInput, (error: Error) => {
              if (!inputAccepted && error instanceof AppError && error.code === 'CODEX_RPC_UNCONFIRMED') {
                onEvent({ type: 'input.uncertain' });
              }
              failCompact(error.message);
            });
          };
          // The compaction row says why; the `error` event tells the runtime it
          // is on screen, so the run ends as failed without a second message.
          const failCompact = (reason: string) => {
            if (settled) return;
            onEvent({ type: 'error', message: reason });
            finish(new Error(reason));
          };
          const abort = () => {
            if (shared && turnId) void call('turn/interrupt', { threadId, turnId }).catch(() => {});
            else if (queuedSubmissionId) void cancelQueuedTurn(queuedSubmissionId).catch(() => {});
            finish(new Error('Codex turn aborted.'));
          };
          function finish(error?: Error) {
            if (settled) return;
            settled = true;
            // A compaction still running when the run ends was stopped or failed with it.
            if (error) compactions.endAll(signal.aborted ? COMPACTION_CANCELLED : error.message);
            if (activeReplies.get(sessionId) === sendReply) activeReplies.delete(sessionId);
            removeExit();
            removeRequest?.();
            // A sync question ends with its turn; a late answer must not look accepted.
            for (const requestId of addedRequests) {
              const pending = pendingQuestions.get(requestId);
              if (!pending?.respond) continue;
              pendingQuestions.delete(requestId);
              pending.publish(createNormalizedMessage({ kind: 'permission_cancelled', provider: 'codex', sessionId, requestId }));
            }
            removeNotification();
            signal.removeEventListener('abort', abort);
            if (error) reject(error);
            else resolve();
          }
          activeReplies.set(sessionId, sendReply);
          signal.addEventListener('abort', abort, { once: true });
          if (signal.aborted) {
            abort();
            return;
          }
          if (compact) {
            compactions.startManual(compact.focus);
            if (compactTurn === 'compaction') {
              startCompaction();
              return;
            }
          }
          const input = compact?.focus ? [{ type: 'text', text: buildCompactFocusMessage(compact.focus) }] : options.input;
          const start = shared
            ? call('thread/queue/add', { threadId, input, clientUserMessageId })
            : call('turn/start', { threadId, input, effort: options.effort });
          void start.then((result) => {
            const response = readObjectRecord(result);
            acceptInput();
            if (shared) {
              queuedSubmissionId = response?.queuedSubmission?.id;
              if (signal.aborted && queuedSubmissionId && !turnId) {
                void cancelQueuedTurn(queuedSubmissionId).catch(() => {});
              } else if (!turnId) {
                writer.send(createNormalizedMessage({ kind: 'status', provider: 'codex', sessionId, text: 'Waiting in the Codex queue using this session’s model and permissions…' }));
              }
            } else {
              turnId ??= response?.turn?.id;
            }
          }, (error: Error) => {
            if (!inputAccepted && error instanceof AppError && error.code === 'CODEX_RPC_UNCONFIRMED') {
              onEvent({ type: 'input.uncertain' });
            }
            if (shared && error instanceof AppError && readObjectRecord(error.details)?.rpcCode === -32601) {
              finish(new AppError('The running Codex daemon does not support its native queue.', { code: 'CODEX_NATIVE_QUEUE_UNAVAILABLE' }));
            } else if (compact) {
              failCompact(error.message);
            } else {
              finish(error);
            }
          });
        });
      };
      if (options.shared && options.threadId) {
        const release = await subscribeSharedCodexThread(options.shared, options.threadId);
        try {
          await run(options.shared);
        } finally {
          await release();
        }
      } else {
        await withAppServer(run, signal, true);
      }
    } finally {
      if (compact) compactingSessions.delete(sessionId);
      // An async question outlives its turn unless the run was stopped.
      for (const requestId of addedRequests) {
        const pending = pendingQuestions.get(requestId);
        if (pending && (signal.aborted || pending.respond)) {
          pendingQuestions.delete(requestId);
          pending.publish(createNormalizedMessage({ kind: 'permission_cancelled', provider: 'codex', sessionId, requestId }));
        }
      }
    }
  },

  async steer(sessionId: string, input: AnyRecord[], clientUserMessageId: string, onUncertain?: () => void): Promise<boolean> {
    // Neither the hidden focus turn nor a compaction may take the user's message.
    if (compactingSessions.has(sessionId)) return false;
    return await activeReplies.get(sessionId)?.(input, clientUserMessageId, onUncertain) ?? false;
  },

  async resolve(requestId: string, decision: ProviderPermissionDecision) {
    const pending = pendingQuestions.get(requestId);
    if (!pending || pending.answerState === 'submitting' || pending.userId !== decision.userId) return;
    if (decision.allow && pending.answerState === 'uncertain') return;

    // A dismissed panel skips every question; a question left empty is skipped alone.
    const answers = pending.questions.map(({ question }, index) => (decision.allow
      ? readAnswer(decision, question, index)
      : { labels: [] as string[], notes: undefined }));
    const finish = (content: string) => {
      pendingQuestions.delete(requestId);
      pending.publish(createNormalizedMessage({
        id: `${pending.toolId}_result`,
        kind: 'tool_result',
        provider: 'codex',
        sessionId: pending.sessionId,
        toolId: pending.toolId,
        content,
        isError: false,
        // A secret answer never reaches the card; it shows as `***`.
        toolUseResult: {
          answers: Object.fromEntries(pending.questions.flatMap(({ question, secret }, index) => (
            answers[index].labels.length ? [[question, secret ? '***' : answers[index].labels.join(', ')]] : []))),
          annotations: Object.fromEntries(pending.questions.flatMap(({ question, secret }, index) => (
            answers[index].notes && !secret ? [[question, { notes: answers[index].notes }]] : []))),
        },
      }));
      pending.publish(createNormalizedMessage({ kind: 'permission_resolved', provider: 'codex', sessionId: pending.sessionId, requestId }));
    };

    if (pending.respond) {
      // Codex's own TUI sends the picked labels, then the notes as one more entry.
      const result = {
        answers: Object.fromEntries(pending.questions.map(({ id }, index) => [id, {
          answers: [...answers[index].labels, ...(answers[index].notes ? [`${NOTE_PREFIX}${answers[index].notes}`] : [])],
        }])),
      };
      pending.respond(result);
      finish(pending.questions.some(({ secret }) => secret) ? 'Answered' : JSON.stringify(result));
      return;
    }

    const replies = pending.questions.map(({ question, id }, index) => {
      const { labels, notes } = answers[index];
      const answer = [labels.join(', '), notes ? `${NOTE_PREFIX}${notes}` : ''].filter(Boolean).join('\n');
      return { question, questionItemId: id, answer: answer || SKIPPED_ANSWER };
    });
    pending.answerState = 'submitting';
    pending.answerError = undefined;
    if (decision.allow) pending.answerDraft = answers.map(({ labels, notes }) => ({ answer: labels.join(', '), ...(notes ? { notes } : {}) }));
    pending.publish(questionEvent(requestId, pending));
    try {
      const text = `<send_user_message_question_reply>\n${JSON.stringify(replies)}\n</send_user_message_question_reply>`;
      const send = activeReplies.get(pending.sessionId);
      if (send) {
        if (!await send([{ type: 'text', text }])) throw new Error('Codex has not started the current turn.');
      }
      else {
        const admission = await pending.followUp?.(text);
        if (admission === 'uncertain') {
          throw new AppError('Codex may have received the answers. Check the conversation before sending them again.', { code: 'CODEX_RPC_UNCONFIRMED' });
        }
        if (!admission) throw new Error('Codex could not start a turn with these answers. Try submitting again.');
      }
      finish(text);
    } catch (error) {
      if (!pendingQuestions.has(requestId)) return;
      pending.answerState = error instanceof AppError && error.code === 'CODEX_RPC_UNCONFIRMED' ? 'uncertain' : undefined;
      pending.answerError = error instanceof Error ? error.message : String(error);
      pending.publish(questionEvent(requestId, pending));
    }
  },

  listPending(sessionId: string) {
    return Array.from(pendingQuestions, ([requestId, pending]) => ({ requestId, pending }))
      .filter(({ pending }) => pending.sessionId === sessionId)
      .map(({ requestId, pending }) => questionEvent(requestId, pending));
  },
};
