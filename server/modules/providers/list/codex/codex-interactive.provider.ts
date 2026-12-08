import { randomUUID } from 'node:crypto';

import type { AnyRecord, CodexAppServerConnection, CodexInputAdmission, NormalizedMessage, ProviderPermissionDecision, ProviderRuntimeWriter } from '@/shared/types.js';
import { AppError, createNormalizedMessage, readObjectRecord } from '@/shared/utils.js';

import { withAppServer } from './codex-app-server.client.js';
import { subscribeSharedCodexThread } from './codex-daemon.client.js';

type AsyncQuestion = {
  question: string;
  questionItemId: string;
  options: { label: string }[];
};

type PendingQuestions = {
  sessionId: string;
  userId: ProviderRuntimeWriter['userId'];
  publish: (event: NormalizedMessage) => void;
  questions: AsyncQuestion[];
  followUp: (text: string) => Promise<CodexInputAdmission | false>;
  answerState?: 'submitting' | 'uncertain';
  answerError?: string;
  answerDraft?: string[];
};

const pendingQuestions = new Map<string, PendingQuestions>();
const activeReplies = new Map<string, (input: AnyRecord[], clientUserMessageId?: string, onUncertain?: () => void) => Promise<boolean>>();

function questionEvent(requestId: string, pending: PendingQuestions) {
  return createNormalizedMessage({
    kind: 'permission_request',
    provider: 'codex',
    sessionId: pending.sessionId,
    requestId,
    toolName: 'AskUserQuestion',
    input: { questions: pending.questions.map(({ question, options }) => ({ question, options })) },
    context: {
      answerFormat: 'codex-async', answerState: pending.answerState, answerError: pending.answerError, answerDraft: pending.answerDraft,
    },
  });
}

function readQuestions(item: AnyRecord): AsyncQuestion[] {
  if (item.type !== 'agentMessage' || item.delivery !== 'async' || !Array.isArray(item.questions) || typeof item.id !== 'string') {
    return [];
  }
  return item.questions.flatMap((value: unknown, index: number) => {
    const question = readObjectRecord(value);
    if (typeof question?.title !== 'string' || !question.title.trim()) return [];

    // Codex addresses each question by its tool-call id and position in the group.
    return [{
      question: question.title,
      questionItemId: JSON.stringify(['request_user_input_async', item.id, index]),
      options: Array.isArray(question.options)
        ? question.options.filter((label: unknown): label is string => typeof label === 'string').map((label: string) => ({ label }))
        : [],
    }];
  });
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
  }): Promise<void> {
    const { sessionId, signal, writer, followUp, onEvent } = options;
    const publish = options.publishQuestion ?? ((event) => writer.send(event));
    const addedRequests: string[] = [];
    try {
      const run = async ({ call, onNotification, onExit }: CodexAppServerConnection) => {
        const shared = options.shared;
        const params = {
          cwd: options.cwd,
          model: options.model,
          sandbox: options.sandbox,
          approvalPolicy: options.approvalPolicy,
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
        const commands = new Map<string, AnyRecord>();
        const steerReceipts = new Map<string, () => void>();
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
                  const pending = { sessionId, userId: writer.userId, publish, questions, followUp };
                  addedRequests.push(requestId);
                  pendingQuestions.set(requestId, pending);
                  writer.send(questionEvent(requestId, pending));
                  return;
                }
              }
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
              onEvent(error ? { type: 'turn.failed', error } : { type: 'turn.completed', contextUsage });
              finish();
            }
          });
          const abort = () => {
            if (shared && turnId) void call('turn/interrupt', { threadId, turnId }).catch(() => {});
            else if (queuedSubmissionId) void cancelQueuedTurn(queuedSubmissionId).catch(() => {});
            finish(new Error('Codex turn aborted.'));
          };
          function finish(error?: Error) {
            if (activeReplies.get(sessionId) === sendReply) activeReplies.delete(sessionId);
            removeExit();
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
          const start = shared
            ? call('thread/queue/add', { threadId, input: options.input, clientUserMessageId })
            : call('turn/start', { threadId, input: options.input, effort: options.effort });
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
    } catch (error) {
      if (signal.aborted) {
        for (const requestId of addedRequests) {
          if (pendingQuestions.delete(requestId)) {
            publish(createNormalizedMessage({ kind: 'permission_cancelled', provider: 'codex', sessionId, requestId }));
          }
        }
      }
      throw error;
    }
  },

  async steer(sessionId: string, input: AnyRecord[], clientUserMessageId: string, onUncertain?: () => void): Promise<boolean> {
    return await activeReplies.get(sessionId)?.(input, clientUserMessageId, onUncertain) ?? false;
  },

  async resolve(requestId: string, decision: ProviderPermissionDecision) {
    const pending = pendingQuestions.get(requestId);
    if (!pending || pending.answerState === 'submitting' || pending.userId !== decision.userId) return;

    const answers = readObjectRecord(decision.updatedInput)?.answers;
    const replies = pending.questions.flatMap(({ question, questionItemId }, index) => {
      const answer = Array.isArray(answers?.[index]) ? answers[index][0] : undefined;
      return typeof answer === 'string' && answer.trim() ? [{ question, questionItemId, answer }] : [];
    });

    if (decision.allow && pending.answerState === 'uncertain') return;
    if (decision.allow && replies.length !== pending.questions.length) {
      pending.answerError = 'Please answer each question before submitting.';
      pending.publish(questionEvent(requestId, pending));
      return;
    }

    pending.answerState = 'submitting';
    pending.answerError = undefined;
    if (decision.allow) {
      pending.answerDraft = replies.map(({ answer }) => answer);
      pending.publish(questionEvent(requestId, pending));
    }
    try {
      if (decision.allow && replies.length > 0) {
        const text = `<send_user_message_question_reply>\n${JSON.stringify(replies)}\n</send_user_message_question_reply>`;
        const send = activeReplies.get(pending.sessionId);
        if (send) {
          if (!await send([{ type: 'text', text }])) throw new Error('Codex has not started the current turn.');
        }
        else {
          const admission = await pending.followUp(text);
          if (admission === 'uncertain') {
            throw new AppError('Codex may have received the answers. Check the conversation before sending them again.', { code: 'CODEX_RPC_UNCONFIRMED' });
          }
          if (!admission) throw new Error('Codex could not start a turn with these answers. Try submitting again.');
        }
      }
      pendingQuestions.delete(requestId);
      pending.publish(createNormalizedMessage({ kind: 'permission_resolved', provider: 'codex', sessionId: pending.sessionId, requestId }));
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
