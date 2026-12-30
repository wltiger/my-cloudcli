/**
 * OpenAI Codex SDK Integration
 * =============================
 *
 * This module provides integration with the OpenAI Codex SDK for non-interactive
 * chat sessions. It mirrors the Claude runtime adapter for consistency.
 *
 * ## Usage
 *
 * - codexRuntime.run(command, options, writer, context) - Execute a streamed prompt
 * - codexRuntime.abort(sessionId) - Cancel an active session
 */

import { setTimeout as wait } from 'node:timers/promises';

import { Codex } from '@openai/codex-sdk';
import type { ModelReasoningEffort, Thread, ThreadOptions } from '@openai/codex-sdk';

import { notifyRunFailed, notifyRunStopped } from '@/modules/notifications/index.js';
import { resolveCustomModelDefaultEffort } from '@/modules/providers/services/custom-model-endpoint.js';
import { providerTokenUsageService, summarizeCodexTokenUsage } from '@/modules/providers/services/provider-token-usage.service.js';
import {
  appendFilesInputTag,
  buildCodexInputItems,
  normalizeImageDescriptors,
  createCompleteMessage,
  createNormalizedMessage,
} from '@/shared/index.js';
import type { AnyRecord, ProviderRuntimeContext, ProviderRuntimeWriter } from '@/shared/index.js';
import { AppError, readObjectRecord } from '@/shared/utils.js';
// Not re-exported through the `@/shared/index.js` barrel yet (same seam the
// Claude side-question provider already uses), so imported directly.
import type { SideQuestionOutcome, SideQuestionRequest, SideQuestionSink } from '@/shared/types.js';

import { codexAppServer } from './codex-app-server.client.js';
import { createCodexProcessEnv, resolveCodexCli } from './codex-cli.js';
import { CODEX_COMPACT_NO_THREAD, isCodexSteerRefusal, readCodexCompactCommand } from './codex-compaction.js';
import { findSharedCodexThread, listActiveCodexThreads, subscribeSharedCodexThread } from './codex-daemon.client.js';
import { codexInteractive } from './codex-interactive.provider.js';

type ActiveCodexSession = {
  status: 'running' | 'aborted' | 'completed';
  abortController: AbortController;
  startedAt: string;
};

const activeCodexSessions = new Map<string, ActiveCodexSession>();

// Codex CLI requires non-whitespace stdin even when --image arguments are
// present, so attachment-only turns need a small text instruction.
const CODEX_IMAGE_ONLY_PROMPT = 'Please analyze the attached image(s).';

function isWriterConflict(error: unknown): boolean {
  return (error instanceof AppError && error.code === 'CODEX_NATIVE_QUEUE_UNAVAILABLE')
    || (error instanceof Error && /thread [\da-f-]+ already has an active writer/i.test(error.message));
}

function interactiveInput(input: string | ReturnType<typeof buildCodexInputItems>): AnyRecord[] {
  return typeof input === 'string'
    ? [{ type: 'text', text: input }]
    : input.map((item) => item.type === 'local_image' ? { ...item, type: 'localImage' } : item);
}

/**
 * Item types whose in-flight updates are worth showing. These are the ones a
 * user waits on — a shell command's output, an MCP call, and the running plan.
 */
const PROGRESSIVE_CODEX_ITEM_TYPES = new Set(['command_execution', 'mcp_tool_call', 'todo_list']);

/**
 * Transform Codex SDK event to WebSocket message format
 * @param {object} event - SDK event
 * @returns {object} - Transformed event for WebSocket
 */
function transformCodexEvent(event: AnyRecord): AnyRecord {
  // Map SDK event types to a consistent format
  switch (event.type) {
    case 'item.started':
    case 'item.updated':
    case 'item.completed':
      const item = event.item;
      if (!item) {
        return { type: event.type, item: null };
      }

      // `itemId` is the SDK's stable per-item id. Carrying it through means an
      // in-progress row and its later completion normalize to the same message
      // id, so the client updates one transcript entry instead of appending a
      // new one for every progress tick.
      switch (item.type) {
        case 'agent_message':
          return {
            type: 'item',
            itemType: 'agent_message',
            itemId: item.id,
            message: {
              role: 'assistant',
              content: item.text
            }
          };

        case 'reasoning':
          return {
            type: 'item',
            itemType: 'reasoning',
            itemId: item.id,
            message: {
              role: 'assistant',
              content: item.text,
              isReasoning: true
            }
          };

        case 'command_execution':
          return {
            type: 'item',
            itemType: 'command_execution',
            itemId: item.id,
            command: item.command,
            output: item.aggregated_output,
            exitCode: item.exit_code,
            status: item.status
          };

        case 'file_change':
          return {
            type: 'item',
            itemType: 'file_change',
            itemId: item.id,
            changes: item.changes,
            status: item.status
          };

        case 'mcp_tool_call':
          return {
            type: 'item',
            itemType: 'mcp_tool_call',
            itemId: item.id,
            server: item.server,
            tool: item.tool,
            arguments: item.arguments,
            result: item.result,
            error: item.error,
            status: item.status
          };

        case 'web_search':
          return {
            type: 'item',
            itemType: 'web_search',
            itemId: item.id,
            query: item.query
          };

        case 'todo_list':
          return {
            type: 'item',
            itemType: 'todo_list',
            itemId: item.id,
            items: item.items
          };

        case 'error':
          return {
            type: 'item',
            itemType: 'error',
            itemId: item.id,
            message: {
              role: 'error',
              content: item.message
            }
          };

        default:
          return {
            type: 'item',
            itemType: item.type,
            itemId: item.id,
            item: item
          };
      }

    case 'turn.started':
      return {
        type: 'turn_started'
      };

    case 'turn.failed':
      return {
        type: 'turn_failed',
        error: event.error
      };

    case 'thread.started':
      return {
        type: 'thread_started',
        threadId: event.thread_id || event.id
      };

    case 'error':
      return {
        type: 'error',
        message: event.message
      };

    default:
      return {
        type: event.type,
        data: event
      };
  }
}

/**
 * Map permission mode to Codex SDK options
 * @param {string} permissionMode - 'default', 'acceptEdits', or 'bypassPermissions'
 * @returns {object} - { sandboxMode, approvalPolicy }
 */
function mapPermissionModeToCodexOptions(permissionMode: string): Pick<ThreadOptions, 'sandboxMode' | 'approvalPolicy'> {
  switch (permissionMode) {
    case 'acceptEdits':
      return {
        sandboxMode: 'workspace-write',
        approvalPolicy: 'never'
      };
    case 'bypassPermissions':
      return {
        sandboxMode: 'danger-full-access',
        approvalPolicy: 'never'
      };
    case 'default':
    default:
      return {
        sandboxMode: 'workspace-write',
        // Current Codex CLI versions reject the retired `untrusted` policy.
        // Keep sandboxing enabled; exec cannot grant interactive approval requests.
        approvalPolicy: 'on-request'
      };
  }
}

/**
 * Execute a Codex query with streaming
 * @param {string} command - The prompt to send
 * @param {object} options - Options including cwd, sessionId, model, permissionMode
 * @param {WebSocket|object} ws - WebSocket connection or response writer
 */
async function queryCodex(
  command: string,
  options: AnyRecord = {},
  ws: ProviderRuntimeWriter,
  context: ProviderRuntimeContext,
) {
  const {
    sessionId,
    sessionSummary,
    cwd,
    projectPath,
    model,
    effort,
    images,
    files,
    permissionMode = 'default',
    onCodexQuestionReply,
    onCodexQuestionEvent,
    onCodexInputAdmission,
    codexInteractiveBrowser,
    useSharedCodex,
  } = options;

  // Callers pass the stable app session id; the SDK resumes threads with the
  // provider-native id recorded on the session row.
  const providerSessionId = context.resolveProviderSessionId(sessionId);

  const resolvedModel = await context.resolveResumeModel(sessionId, model);

  const workingDirectory = cwd || projectPath || process.cwd();
  const { sandboxMode, approvalPolicy } = mapPermissionModeToCodexOptions(permissionMode);
  const catalog = await context.getProviderModels();
  const selectedModel = catalog.OPTIONS.find((option) => option.value === resolvedModel) || null;
  const allowedEfforts = selectedModel?.effort?.values?.map((value) => value.value) || [];
  const requestedEffort = resolveCustomModelDefaultEffort(effort, selectedModel);
  const resolvedEffort = typeof requestedEffort === 'string' && requestedEffort !== 'default' && allowedEfforts.includes(requestedEffort)
    ? requestedEffort as ModelReasoningEffort
    : undefined;

  let thread: Thread | undefined;
  // Provider-native thread id (starts as the resume id, or is captured from
  // the stream for brand-new sessions).
  let capturedSessionId = providerSessionId;
  let sessionCreatedSent = false;
  // A user abort ends the run on one of two paths (the loop breaks, or the SDK
  // throws its AbortError); either way it is reported as a cancellation.
  const notifyCodexRunAborted = () => {
    notifyRunStopped({
      userId: ws?.userId || null,
      provider: 'codex',
      sessionId: sessionId || capturedSessionId || null,
      sessionName: sessionSummary,
      stopReason: 'aborted'
    });
  };
  let terminalFailure: { message: string } | null = null;
  let turnStarted = false;
  // Codex surfaces API failures as streamed error items/turn.failed events, and
  // then the SDK also throws "Codex Exec exited with code N: <stderr>" once the
  // process dies. Showing both means the rendered error is followed by a raw
  // stderr dump of unrelated CLI log lines, so the thrown wrapper is dropped
  // when the stream already reported the failure.
  let errorSurfaced = false;
  const abortController = new AbortController();
  // Session-map key: the app session id when the caller supplied one, else
  // the provider-native thread id once captured (legacy/direct API callers).
  const sessionKey = () => sessionId || capturedSessionId || null;

  try {
    const registerSession = (id: string | null) => {
      if (!id) {
        return;
      }
      activeCodexSessions.set(id, {
        status: 'running',
        abortController,
        startedAt: new Date().toISOString()
      });
    };

    if (sessionKey()) {
      registerSession(sessionKey());
    }

    // Execute with streaming. Turns with image attachments send structured
    // input items so Codex reads the images from their local asset paths.
    const promptWithFiles = appendFilesInputTag(command, files);
    const normalizedImages = normalizeImageDescriptors(images);
    const promptWithImageFallback = !promptWithFiles.trim() && normalizedImages.length > 0
      ? CODEX_IMAGE_ONLY_PROMPT
      : promptWithFiles;
    const turnInput = normalizedImages.length > 0
      ? buildCodexInputItems(promptWithImageFallback, normalizedImages, workingDirectory)
      : promptWithFiles;
    const sendTokenBudget = (tokenBudget: ReturnType<typeof summarizeCodexTokenUsage>) => {
      if (tokenBudget) {
        sendMessage(ws, createNormalizedMessage({ kind: 'status', text: 'token_budget', tokenBudget, sessionId: capturedSessionId || sessionId || null, provider: 'codex' }));
      }
    };
    let handedOff = false;
    const handleEvent = (event: AnyRecord) => {
      if (abortController.signal.aborted) return;
      if (event.type === 'input.accepted' || event.type === 'input.uncertain') {
        if (typeof onCodexInputAdmission === 'function') {
          onCodexInputAdmission(event.type === 'input.accepted' ? 'accepted' : 'uncertain');
        }
        return;
      }
      if (event.type === 'input.handed_off') {
        handedOff = true;
        sendMessage(ws, createNormalizedMessage({
          kind: 'task_notification', provider: 'codex', sessionId, status: 'running',
          summary: 'Codex accepted the message. Live updates disconnected; check the Codex session for its progress.',
        }));
        return;
      }
      if (event.type === 'turn.started') {
        turnStarted = true;
        sendMessage(ws, createNormalizedMessage({ kind: 'status', provider: 'codex', sessionId: capturedSessionId || sessionId || null, text: 'Running…' }));
      }
      if (event.type === 'steer.delivered') {
        const text = event.item.content?.filter((item: AnyRecord) => item.type === 'text').map((item: AnyRecord) => item.text).join('\n');
        sendMessage(ws, createNormalizedMessage({ kind: 'text', role: 'user', id: event.item.clientId, content: text ?? '', provider: 'codex', sessionId }));
        return;
      }
      if (event.type === 'turn.completed') {
        // Only App Server includes the current context snapshot. The SDK's
        // usage here can be cumulative and does not carry the actual window.
        sendTokenBudget(summarizeCodexTokenUsage(event.contextUsage));
        return;
      }
      // Capture thread/session id lazily from the stream (Codex emits this asynchronously).
      if (event.type === 'thread.started') {
        const discoveredSessionId = typeof event.thread_id === 'string' ? event.thread_id : null;
        if (discoveredSessionId && !capturedSessionId) {
          capturedSessionId = discoveredSessionId;
          registerSession(sessionKey());

          if (ws.setSessionId && typeof ws.setSessionId === 'function') {
            ws.setSessionId(discoveredSessionId);
          }

          if (!providerSessionId && !sessionCreatedSent) {
            sessionCreatedSent = true;
            sendMessage(ws, createNormalizedMessage({ kind: 'session_created', newSessionId: capturedSessionId, sessionId: capturedSessionId, provider: 'codex' }));
          }
        }
      }

      // Progress events used to be dropped, so a long shell command or a
      // growing plan showed nothing until it finished. They are forwarded now;
      // every item carries a stable id, so the client replaces the row it
      // already has rather than stacking a new one per tick. Text items are
      // still skipped mid-flight because assistant prose arrives through the
      // separate streaming path.
      if (
        (event.type === 'item.started' || event.type === 'item.updated')
        && !PROGRESSIVE_CODEX_ITEM_TYPES.has(event.item?.type)
      ) {
        return;
      }

      const transformed = transformCodexEvent(event);
      if (transformed.type === 'error' || transformed.itemType === 'error') {
        errorSurfaced = true;
      }

      // Normalize the transformed event into NormalizedMessage(s) via adapter
      const normalizedMsgs = context.normalizeMessage(transformed, capturedSessionId || sessionId || null);
      for (const msg of normalizedMsgs) {
        sendMessage(ws, msg);
      }

      if (event.type === 'turn.failed' && !terminalFailure) {
        terminalFailure = event.error || new Error('Turn failed');
        errorSurfaced = true;
        // Notifications are app-facing, so they carry the app session id.
        notifyRunFailed({
          userId: ws?.userId || null,
          provider: 'codex',
          sessionId: sessionId || capturedSessionId || null,
          sessionName: sessionSummary,
          error: terminalFailure
        });
      }
    };

    // Every `/compact` runs over app-server, a queued one too (codex-compaction.ts).
    const compact = readCodexCompactCommand(command);
    if (compact && !providerSessionId) throw new AppError(CODEX_COMPACT_NO_THREAD, { code: 'CODEX_COMPACT_REFUSED', statusCode: 409 });
    const hasQuestionReply = typeof onCodexQuestionReply === 'function';
    const browserChat = (hasQuestionReply && codexInteractiveBrowser !== false) || Boolean(compact);
    const getSharedThread = () => useSharedCodex && providerSessionId ? findSharedCodexThread(providerSessionId) : null;
    let shared = await getSharedThread();
    if (sessionId && (browserChat || shared)) {
      const retryUntil = Date.now() + 75_000;
      let reportedWait = false;
      while (!abortController.signal.aborted) {
        try {
          await codexInteractive.run({
            sessionId,
            threadId: providerSessionId,
            cwd: workingDirectory,
            model: resolvedModel,
            effort: resolvedEffort,
            sandbox: sandboxMode,
            approvalPolicy,
            input: interactiveInput(turnInput),
            signal: abortController.signal,
            writer: ws,
            followUp: hasQuestionReply ? onCodexQuestionReply : async () => false,
            publishQuestion: onCodexQuestionEvent,
            onEvent: handleEvent,
            shared: shared?.connection,
            compact,
          });
          break;
        } catch (error) {
          if (!browserChat || !providerSessionId || turnStarted || !isWriterConflict(error) || Date.now() >= retryUntil) throw error;
          if (!reportedWait) {
            sendMessage(ws, createNormalizedMessage({ kind: 'status', provider: 'codex', sessionId, text: 'Waiting for Codex to release this session…' }));
            reportedWait = true;
          }
          await wait(2_500, undefined, { signal: abortController.signal });
          shared = await getSharedThread();
        }
      }
    } else {
      // Non-interactive callers keep the SDK's existing exec transport.
      const cli = resolveCodexCli();
      const codex = cli?.source === 'user'
        ? new Codex({ codexPathOverride: cli.executablePath, env: createCodexProcessEnv(cli) })
        : new Codex();
      const threadOptions: ThreadOptions = {
        workingDirectory,
        skipGitRepoCheck: true,
        sandboxMode,
        approvalPolicy,
        model: resolvedModel,
        modelReasoningEffort: resolvedEffort,
      };
      thread = providerSessionId ? codex.resumeThread(providerSessionId, threadOptions) : codex.startThread(threadOptions);
      const streamedTurn = await thread.runStreamed(turnInput, { signal: abortController.signal });
      let completed = false;
      for await (const event of streamedTurn.events) {
        if (abortController.signal.aborted) break;
        if (event.type === 'turn.completed') completed = true;
        else handleEvent(event);
      }
      const threadId = capturedSessionId || thread.id;
      if (completed && threadId && !abortController.signal.aborted) {
        // Once the SDK stream has closed, the native rollout can supply the
        // same snapshot used when opening or refreshing the conversation.
        const tokenBudget = await providerTokenUsageService.getCodexThreadUsage(threadId, sessionId).catch(() => null);
        if (!abortController.signal.aborted) sendTokenBudget(tokenBudget);
      }
    }

    // Send the terminal completion event — skipped for aborted runs, whose
    // terminal `complete` (aborted: true) was already sent by abort-session.
    const runSession = activeCodexSessions.get(sessionKey() || '');
    const runAborted = runSession?.status === 'aborted' || abortController.signal.aborted;
    if (!runAborted) {
      sendMessage(ws, createCompleteMessage({
        provider: 'codex',
        sessionId: capturedSessionId || sessionId || null,
        actualSessionId: capturedSessionId || thread?.id || sessionId || null,
        exitCode: terminalFailure ? 1 : 0,
      }));
      if (!terminalFailure && !handedOff) {
        notifyRunStopped({
          userId: ws?.userId || null,
          provider: 'codex',
          sessionId: sessionId || capturedSessionId || null,
          sessionName: sessionSummary,
          stopReason: 'completed'
        });
      }
    } else if (!terminalFailure) {
      notifyCodexRunAborted();
    }

  } catch (error) {
    const session = activeCodexSessions.get(sessionKey() || '');
    const runError = error instanceof Error ? error : new Error(String(error));
    const wasAborted =
      session?.status === 'aborted' ||
      runError.name === 'AbortError' ||
      runError.message.toLowerCase().includes('aborted');

    if (!wasAborted) {
      const writerBusy = !turnStarted && isWriterConflict(runError);
      if (!writerBusy) console.error('[Codex] Error:', error);

      if (!errorSurfaced) {
        // Check if Codex SDK is available for a clearer error message
        const installed = await context.isProviderInstalled();
        const errorContent = writerBusy
          ? 'This Codex session is still open in another process.'
          : runError instanceof AppError && runError.code === 'CODEX_RPC_UNCONFIRMED'
          ? 'Codex may have received the message. Check the Codex session before sending it again.'
          : !installed
          ? 'Codex CLI is not configured. Please set up authentication first.'
          : runError.message;

        sendMessage(ws, createNormalizedMessage({ kind: 'error', content: errorContent, ...(writerBusy ? { code: 'codex_thread_busy' } : {}), sessionId: capturedSessionId || sessionId || null, provider: 'codex' }));
      }
      sendMessage(ws, createCompleteMessage({
        provider: 'codex',
        sessionId: capturedSessionId || sessionId || null,
        exitCode: 1,
      }));
      if (!terminalFailure && !writerBusy) {
        notifyRunFailed({
          userId: ws?.userId || null,
          provider: 'codex',
          sessionId: sessionId || capturedSessionId || null,
          sessionName: sessionSummary,
          error
        });
      }
    } else if (!terminalFailure && (session?.status === 'aborted' || abortController.signal.aborted)) {
      // The SDK rethrows the spawn AbortError once the CLI is killed. Only a
      // real user abort counts; an error that merely mentions "aborted" stays
      // silent as before.
      notifyCodexRunAborted();
    }

  } finally {
    // Update session status
    if (sessionKey()) {
      const session = activeCodexSessions.get(sessionKey() || '');
      if (session) {
        session.status = session.status === 'aborted' ? 'aborted' : 'completed';
      }
    }
  }
}

async function steerCodex(sessionId: string, command: string, options: AnyRecord, context: ProviderRuntimeContext) {
  // A `/compact` is never text for a running turn: refused, it waits in the queue as its own run.
  if (readCodexCompactCommand(command)) return false;
  const prompt = appendFilesInputTag(command, options.files);
  const images = normalizeImageDescriptors(options.images);
  const input = interactiveInput(images.length > 0 ? buildCodexInputItems(prompt.trim() ? prompt : CODEX_IMAGE_ONLY_PROMPT, images, options.cwd) : prompt);
  try {
    if (await codexInteractive.steer(sessionId, input, options.messageId, options.onUncertain)) return true;
  } catch (error) {
    if (isCodexSteerRefusal(error)) return false;
    throw error;
  }

  const threadId = context.resolveProviderSessionId(sessionId);
  const shared = threadId && await findSharedCodexThread(threadId);
  if (!threadId || !shared || !shared.active) return false;
  const { connection } = shared;
  const turns = readObjectRecord(await connection.call('thread/turns/list', { threadId, limit: 1, sortDirection: 'desc' }).catch(() => null));
  const turn = turns?.data?.[0];
  if (turn?.status !== 'inProgress' || typeof turn.id !== 'string') return false;
  const release = await subscribeSharedCodexThread(connection, threadId).catch(() => null);
  if (!release) return false;
  const finish = () => {
    clearTimeout(timeout);
    removeNotification();
    removeExit();
    void release();
  };
  const unconfirmed = () => {
    options.onUncertain?.();
    finish();
  };
  const removeExit = connection.onExit(unconfirmed);
  const timeout = setTimeout(unconfirmed, 10 * 60_000);
  timeout.unref();
  const removeNotification = connection.onNotification((method, params) => {
    const itemEvent = readObjectRecord(params);
    if (itemEvent?.threadId !== threadId) return;
    if (method === 'item/started' && itemEvent.item?.type === 'userMessage' && itemEvent.item.clientId === options.messageId) {
      options.onDelivered?.();
      finish();
    } else if (method === 'turn/completed' && itemEvent.turn?.id === turn.id) {
      finish();
    }
  });
  try {
    await connection.call('turn/steer', { threadId, expectedTurnId: turn.id, input, clientUserMessageId: options.messageId });
    return true;
  } catch (error) {
    if (!(error instanceof AppError && error.code === 'CODEX_RPC_UNCONFIRMED')) finish();
    if (isCodexSteerRefusal(error)) return false;
    throw error;
  }
}

/**
 * Abort an active Codex session
 * @param {string} sessionId - Session ID to abort
 * @returns {boolean} - Whether abort was successful
 */
function abortCodexSession(sessionId: string) {
  const session = activeCodexSessions.get(sessionId);

  if (!session) {
    return false;
  }

  session.status = 'aborted';
  try {
    session.abortController?.abort();
  } catch (error) {
    console.warn(`[Codex] Failed to abort session ${sessionId}:`, error);
  }

  return true;
}

/**
 * Answers one side question on `request.providerSessionId` through
 * `codexAppServer.askSideQuestion` (an ephemeral, read-only fork — see its
 * doc comment), without touching the parent thread or `activeCodexSessions`.
 *
 * Never throws: a missing provider session (no prior turn to fork from, or a
 * resume id not yet captured) and any rejection from the app-server both
 * resolve as an error outcome, as `SideQuestionRuntime` requires.
 */
async function askCodexSideQuestion(
  request: SideQuestionRequest,
  sink: SideQuestionSink,
  _context: ProviderRuntimeContext,
): Promise<SideQuestionOutcome> {
  if (!request.providerSessionId) {
    return { status: 'error', error: 'This Codex session has no provider thread to ask a side question on yet.', answer: '' };
  }

  let answer = '';
  try {
    const text = await codexAppServer.askSideQuestion({
      threadId: request.providerSessionId,
      cwd: request.projectPath || '',
      model: request.model || '',
      question: request.question,
      signal: request.signal,
    }, (delta) => {
      answer += delta;
      sink.delta(delta);
    });
    return { status: 'done', answer: text };
  } catch (error) {
    return { status: 'error', error: error instanceof Error ? error.message : String(error), answer };
  }
}

/** Used by the providers module's CodexProvider to run and abort SDK turns. */
export const codexRuntime = {
  run: queryCodex,
  abort: abortCodexSession,
  steer: steerCodex,
  async hasExternalTurn(providerSessionId: string) {
    return (await findSharedCodexThread(providerSessionId))?.active === true;
  },
  listExternalRuns: listActiveCodexThreads,
  permissions: { resolve: codexInteractive.resolve, listPending: codexInteractive.listPending },
  askSideQuestion: askCodexSideQuestion,
};

/**
 * Helper to send message via WebSocket or writer
 * @param {WebSocket|object} ws - WebSocket or response writer
 * @param {object} data - Data to send
 */
function sendMessage(ws: ProviderRuntimeWriter, data: unknown) {
  try {
    if (ws.isWebSocketWriter) {
      // The gateway writer handles stringification
      ws.send(data);
    } else if (typeof ws.send === 'function') {
      // Raw WebSocket - stringify here
      ws.send(JSON.stringify(data));
    }
  } catch (error) {
    console.error('[Codex] Error sending message:', error);
  }
}

// Clean up old completed sessions periodically
const completedSessionCleanupTimer = setInterval(() => {
  const now = Date.now();
  const maxAge = 30 * 60 * 1000; // 30 minutes

  for (const [id, session] of activeCodexSessions.entries()) {
    if (session.status !== 'running') {
      const startedAt = new Date(session.startedAt).getTime();
      if (now - startedAt > maxAge) {
        activeCodexSessions.delete(id);
      }
    }
  }
}, 5 * 60 * 1000); // Every 5 minutes

// Runtime cleanup should not keep focused tests or one-off scripts alive after
// their provider work has completed.
completedSessionCleanupTimer.unref?.();
