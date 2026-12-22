import { useEffect, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';

import type { ServerEvent,MarkSessionBackgroundWork,MarkSessionIdle,MarkSessionProcessing,PendingPermissionRequest,ProjectSession,LLMProvider,NormalizedMessage,GetSessionActivity,MarkSessionBackground,SideQuestionEvent,SteerOutcome } from '@/shared/types';
import { notifyBackgroundWorkRefused, notifyCodexWriterRefused, notifyRunSettled } from '@/modules/chat/utils/backgroundWorkRefusal';
import { showCompletionTitleIndicator } from '@/modules/chat/utils/pageTitleNotification';
import { playSessionNotification } from '@/shared/spokenSessionNames';
import { noteServerTime, serverNowIso } from '@/shared/serverClock';
import type { SessionStore } from '@/modules/chat/hooks/useSessionStore';
import { normalizedToChatMessages } from '@/modules/chat/hooks/useChatMessages';
import { sideQuestionStore } from '@/modules/chat/hooks/useSideQuestions';
import { clearAskQuestionDraft } from '@/modules/chat/utils/askQuestionDraft';
import { collectRunningBackgroundTasks, listRunningBackgroundLaunches, readBackgroundTaskId, readBackgroundTaskStatus } from '@/modules/chat/utils/backgroundTasks';

const isActionablePermissionRequest = (request: { toolName?: unknown } | null | undefined): boolean => {
  return request?.toolName !== 'ExitPlanMode' && request?.toolName !== 'exit_plan_mode';
};

const hasActionablePermissionRequests = (requests: Array<{ toolName?: unknown }> | null | undefined): boolean => {
  return Array.isArray(requests) && requests.some((request) => isActionablePermissionRequest(request));
};

/**
 * Frame kinds that end the assistant message a session is streaming. Each one
 * lays down a row of its own, so whatever was streaming before it is a
 * finished message: without this boundary every reply in a turn keeps growing
 * into the single row parked at `__streaming_<sessionId>`, and a provider that
 * never emits `stream_end` (Cursor) shows one merged bubble per turn.
 */
const MESSAGE_BOUNDARY_KINDS = new Set(['text', 'thinking', 'tool_use', 'tool_result']);

type UseChatRealtimeHandlersArgs = {
  isActive: boolean;
  subscribe: (listener: (event: ServerEvent) => void) => () => void;
  provider: LLMProvider;
  selectedSession: ProjectSession | null;
  currentSessionId: string | null;
  setTokenBudget: (budget: Record<string, unknown> | null) => void;
  pendingPermissionRequests: PendingPermissionRequest[];
  setPendingPermissionRequests: Dispatch<SetStateAction<PendingPermissionRequest[]>>;
  /**
   * Pending flush timer per session id. Keyed by session because the row each
   * flush writes to is already per session: a single timer let a terminal
   * frame on one session cancel another session's pending flush.
   */
  streamTimersRef: MutableRefObject<Map<string, number>>;
  /**
   * Text streamed so far for the message each session is currently writing,
   * keyed by session id. An entry exists exactly while that session has an
   * open streamed row. A single accumulator flushed a background session's
   * text into whichever session started the timer.
   */
  accumulatedStreamsRef: MutableRefObject<Map<string, string>>;
  /**
   * Highest live `seq` observed per session. Essential for reconnect catch-up:
   * `chat.subscribe` sends this value as `lastSeq` so the server replays only
   * the events this client actually missed. Written here on every sequenced
   * frame; read wherever a `chat.subscribe` is sent (session open, reconnect).
   */
  lastSeqRef: MutableRefObject<Map<string, number>>;
  /** When each session's `chat.subscribe` was last sent; guards stale idle acks. */
  statusCheckSentAtRef: MutableRefObject<Map<string, number>>;
  onSessionProcessing?: MarkSessionProcessing;
  onSessionIdle?: MarkSessionIdle;
  /**
   * Records whether a session still holds work that outlives its turn. Separate
   * from `onSessionProcessing`/`onSessionIdle` on purpose: a session can be
   * idle and still holding work, which is precisely the state that must keep
   * Stop available without keeping the next prompt out.
   */
  onSessionBackgroundWork?: MarkSessionBackgroundWork;
  /** Reports the tasks a session still runs once its turn ends, so it reads as background work rather than idle. */
  onSessionBackground?: MarkSessionBackground;
  getSessionActivity?: GetSessionActivity;
  onWebSocketReconnect?: () => void;
  requestLatestMessages: (sessionId: string, allowNetwork?: boolean) => Promise<void>;
  sessionStore: SessionStore;
  /**
   * Reports what became of a message sent into a running turn, so the
   * composer can settle its card: the server's acceptance or refusal, and —
   * for every live user message, steered or not — `delivered` with its id.
   */
  onSteerOutcome?: (sessionId: string, messageId: string, outcome: SteerOutcome) => void;
};

/* ------------------------------------------------------------------ */
/*  Hook                                                              */
/* ------------------------------------------------------------------ */

/**
 * Routes server events into the session store and processing-state map.
 *
 * This is intentionally a thin reducer over the unified `kind`-based
 * protocol: every frame is keyed by the stable app session id, so there is
 * no session-id handoff, no provider branching, and no navigation here.
 * Sidebar events (`session_upserted`, `loading_progress`) are handled by
 * `useProjectsState`, not in this hook.
 */
export function useChatRealtimeHandlers({
  isActive,
  subscribe,
  provider,
  selectedSession,
  currentSessionId,
  setTokenBudget,
  pendingPermissionRequests,
  setPendingPermissionRequests,
  streamTimersRef,
  accumulatedStreamsRef,
  lastSeqRef,
  statusCheckSentAtRef,
  onSessionProcessing,
  onSessionIdle,
  onSessionBackgroundWork,
  onSessionBackground,
  getSessionActivity,
  onWebSocketReconnect,
  requestLatestMessages,
  sessionStore,
  onSteerOutcome,
}: UseChatRealtimeHandlersArgs) {
  // Session switches can send `chat.subscribe` before this effect has a chance
  // to rebind the websocket listener. Read the visible session id from a ref
  // so a fast `chat_subscribed` ack is matched against the current view, not
  // the previous render's closed-over selection.
  const activeViewSessionIdRef = useRef<string | null>(selectedSession?.id || currentSessionId || null);
  activeViewSessionIdRef.current = selectedSession?.id || currentSessionId || null;
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;

  // Keep the latest pending-permission snapshot available to the websocket
  // listener so back-to-back permission events can dedupe and re-arm the
  // notification sound before React finishes a rerender.
  const pendingPermissionRequestsRef = useRef(pendingPermissionRequests);

  useEffect(() => {
    pendingPermissionRequestsRef.current = pendingPermissionRequests;
  }, [pendingPermissionRequests]);

  useEffect(() => {
    // What a session that has finished responding is left with: the tasks it
    // launched that are still running, or nothing, which marks it idle. The
    // store's records are what the transcript's cards fold their live status
    // from, so this reads the same answer they draw.
    const reportRemainingBackgroundWork = (sid: string) => {
      onSessionBackground?.(sid, collectRunningBackgroundTasks(normalizedToChatMessages(sessionStore.getMessages(sid))));
    };

    /**
     * Ends the message a session is streaming. Closing has to go through
     * `finalizeStreaming`: it re-ids the row away from `__streaming_<sid>`, so
     * the next message's first delta starts a fresh row instead of replacing
     * the one just finished.
     */
    const closeStreamedMessage = (streamSessionId: string) => {
      const pendingFlush = streamTimersRef.current.get(streamSessionId);
      if (pendingFlush) {
        clearTimeout(pendingFlush);
        streamTimersRef.current.delete(streamSessionId);
      }
      const streamedText = accumulatedStreamsRef.current.get(streamSessionId);
      if (streamedText) {
        sessionStore.updateStreaming(streamSessionId, streamedText, provider);
      }
      accumulatedStreamsRef.current.delete(streamSessionId);
      sessionStore.finalizeStreaming(streamSessionId);
    };

    const handleEvent = (msg: ServerEvent) => {
      if (!msg.kind) {
        return;
      }

      const activeViewSessionId = activeViewSessionIdRef.current;
      const sid = (typeof msg.sessionId === 'string' && msg.sessionId) || activeViewSessionId;
      // The notification sound may name only the event's own session: the
      // fallback to the viewed session above would name the wrong one.
      const soundSessionId = (typeof msg.sessionId === 'string' && msg.sessionId) || undefined;

      // Record replay progress for every sequenced live event.
      if (sid && typeof msg.seq === 'number') {
        const known = lastSeqRef.current.get(sid) ?? 0;
        if (msg.seq > known) {
          lastSeqRef.current.set(sid, msg.seq);
        }
      }

      switch (msg.kind) {
        case 'websocket_reconnected':
          onWebSocketReconnect?.();
          return;

        case 'history_truncated': {
          // An already-sent message was replaced. Every client watching this
          // session drops the superseded turns before the replacement streams
          // in, so a second tab does not end up showing the question twice.
          if (sid && typeof msg.anchorId === 'string') {
            sessionStore.truncateAt(sid, msg.anchorId);
          }
          return;
        }

        case 'session_background_work': {
          // Work that outlives a turn started or finished. Broadcast to every
          // client rather than to a run's audience, because the state routinely
          // flips after the run that started it has already ended.
          if (sid) {
            onSessionBackgroundWork?.(sid, msg.outstanding === true);
          }
          return;
        }

        case 'chat_subscribed': {
          // The server stamps this ack as it sends it, which makes it the
          // measure of how far the browser's clock is from the server's.
          noteServerTime(msg.timestamp);

          // Ack for chat.subscribe: authoritative processing state plus any
          // pending tool-permission prompts for the run.
          if (!sid) return;
          const codexSendResults = Array.isArray(msg.codexSendResults) ? msg.codexSendResults : [];
          for (const receipt of codexSendResults) {
            if (typeof receipt?.clientSendId !== 'string') continue;
            if (receipt.refused === true) notifyCodexWriterRefused(sid, receipt.clientSendId);
            else notifyRunSettled(sid, receipt.clientSendId);
          }

          // The ack is the only place a client that was away (reload, dropped
          // socket) learns about a hold whose delta it missed.
          onSessionBackgroundWork?.(sid, msg.backgroundWorkOutstanding === true);

          if (msg.isProcessing) {
            onSessionProcessing?.(sid, msg.externalTurn === true ? { canInterrupt: false } : undefined);
          } else if (msg.externalTurnPending !== true) {
            // Idle ack: ignore it if a newer request started after the
            // subscribe was sent — the ack describes the older state.
            onSessionIdle?.(sid, {
              ifStartedBefore: statusCheckSentAtRef.current.get(sid),
            });
          }

          const isViewedSession = sid === activeViewSessionId;
          if (isViewedSession && Array.isArray(msg.pendingPermissions)) {
            const nextPendingPermissionRequests = msg.pendingPermissions as PendingPermissionRequest[];
            const hadActionablePermissionRequests = hasActionablePermissionRequests(pendingPermissionRequestsRef.current);
            const hasPendingActionablePermissionRequests = hasActionablePermissionRequests(nextPendingPermissionRequests);

            pendingPermissionRequestsRef.current = nextPendingPermissionRequests;
            setPendingPermissionRequests(nextPendingPermissionRequests);

            if (hasPendingActionablePermissionRequests && !hadActionablePermissionRequests) {
              void playSessionNotification({ event: 'attention', sessionId: soundSessionId });
            }
          }
          return;
        }

        case 'codex_external_turn': {
          if (!sid) return;
          if (msg.active === true) {
            onSessionProcessing?.(sid, { canInterrupt: false });
          } else if (msg.refreshHistory === true) {
            onSessionIdle?.(sid);
            if (sid === activeViewSessionId) void requestLatestMessages(sid, isActiveRef.current);
          } else {
            onSessionIdle?.(sid, { ifStartedBefore: statusCheckSentAtRef.current.get(sid) });
          }
          return;
        }

        case 'chat_steer_delivered':
        case 'chat_steer_accepted': {
          // Only the tab that sent the message gets this; it is not a
          // transcript row.
          if (sid && typeof msg.messageId === 'string') {
            onSteerOutcome?.(sid, msg.messageId, msg.kind === 'chat_steer_delivered' ? 'delivered' : 'accepted');
          }
          return;
        }

        case 'protocol_error': {
          // A message sent into a turn that had already ended. The run is not
          // failing — it finished — so nothing is shown or idled here; the
          // composer sends the message as the next turn instead.
          if (sid && msg.code === 'STEER_UNAVAILABLE' && typeof msg.messageId === 'string') {
            onSteerOutcome?.(sid, msg.messageId, 'refused');
            return;
          }
          if (sid && typeof msg.messageId === 'string' && (msg.code === 'STEER_FAILED' || msg.code === 'STEER_DELIVERY_UNKNOWN')) {
            onSteerOutcome?.(sid, msg.messageId, msg.code === 'STEER_FAILED' ? 'failed' : 'uncertain');
            return;
          }
          console.error('[Chat] Protocol error:', msg.code, msg.error);
          // The ✕ on a task whose end never reached this client (its process
          // went away, say): settle its card and chip instead of reporting a
          // failure the user can do nothing about.
          if (sid && msg.code === 'NO_SUCH_TASK' && typeof msg.taskId === 'string') {
            const rows = normalizedToChatMessages(sessionStore.getMessages(sid))
              .filter((message) => readBackgroundTaskId(message) === msg.taskId);
            // A resumed agent can name the task on more than one running row.
            const launches = listRunningBackgroundLaunches(rows);
            for (const launch of launches) {
              handleEvent({
                kind: 'task_status',
                event: 'updated',
                id: `task_gone_${launch.toolId}`,
                sessionId: sid,
                provider,
                timestamp: serverNowIso(),
                taskId: msg.taskId,
                toolUseId: launch.toolId,
                status: 'stopped',
              });
            }
            if (launches.length > 0) {
              return;
            }
            // Its end arrived before the refusal: the card has settled already.
            if (rows.some((message) => {
              const status = readBackgroundTaskStatus(message);
              return status !== undefined && status !== 'running';
            })) {
              return;
            }
          }
          if (sid) {
            // Surface the failure in the conversation and stop the spinner —
            // the run never started (or was rejected), so no `complete` follows.
            // A refused or failed stop request is not about the run, and
            // idling here would drop a response in flight on that session.
            if (msg.code !== 'NO_SUCH_TASK' && msg.code !== 'TASK_ID_REQUIRED' && msg.code !== 'TASK_STOP_FAILED') {
              onSessionIdle?.(sid);
            }
            sessionStore.appendRealtime(sid, {
              id: `protocol_error_${Date.now()}`,
              sessionId: sid,
              timestamp: serverNowIso(),
              provider,
              kind: 'error',
              content: String(msg.error || 'Request failed'),
            } as NormalizedMessage);
          }
          return;
        }

        case 'side_question': {
          // A side question never touches the session's transcript: it goes
          // to the side-question store, for whichever session it names, and
          // never falls through to the message-kind handling below.
          sideQuestionStore.applyEvent(msg as unknown as SideQuestionEvent);
          return;
        }

        // Sidebar/global events — owned by useProjectsState.
        case 'session_upserted':
        case 'loading_progress':
        // Owned by useScheduledMessages, which reads the composer banner's
        // list again. Not a transcript row.
        case 'scheduled_messages_changed':
          return;

        default:
          break;
      }

      /* -------------------------------------------------------------- */
      /*  Provider NormalizedMessage handling                            */
      /* -------------------------------------------------------------- */

      // The server refused a send that could not join the background work it
      // would have had to stop. The error row below still shows why; this also
      // gives the typed message back to the composer.
      if (msg.kind === 'error' && msg.code === 'background_work_not_kept' && msg.sessionId) {
        notifyBackgroundWorkRefused(msg.sessionId);
      }
      if (msg.kind === 'error' && msg.code === 'codex_thread_busy' && msg.sessionId) {
        notifyCodexWriterRefused(String(msg.sessionId), typeof msg.clientSendId === 'string' ? msg.clientSendId : undefined);
      }

      // --- Streaming: buffer per session for performance ---
      // Viewed or not, a session's text reaches the store the same way: its
      // own buffer, flushed by its own timer into its streaming row. Appending
      // raw deltas for background sessions instead gave them one row per chunk.
      if (msg.kind === 'stream_delta') {
        const text = (msg.content as string) || '';
        if (!text || !sid) return;
        // The buffered row `updateStreaming` writes is per session, so the
        // buffer feeding it is too — and it covers background sessions as
        // well, which is why the raw delta frames are not appended on top.
        accumulatedStreamsRef.current.set(sid, (accumulatedStreamsRef.current.get(sid) ?? '') + text);
        if (!streamTimersRef.current.has(sid)) {
          streamTimersRef.current.set(sid, window.setTimeout(() => {
            streamTimersRef.current.delete(sid);
            sessionStore.updateStreaming(sid, accumulatedStreamsRef.current.get(sid) ?? '', provider);
          }, 100));
        }
        return;
      }

      if (msg.kind === 'stream_end') {
        if (sid) {
          closeStreamedMessage(sid);
        }
        return;
      }

      // --- Message boundary: the streamed row ends where a new row starts ---
      // A subagent's rows are the exception. They go inside the card of the
      // call that started it, and a background subagent keeps sending them
      // while the main thread is mid-sentence, so they end nothing.
      if (
        sid
        && accumulatedStreamsRef.current.has(sid)
        && MESSAGE_BOUNDARY_KINDS.has(msg.kind)
        && !msg.parentToolUseId
      ) {
        closeStreamedMessage(sid);
      }

      // --- All other messages: route to store ---
      const shouldPersist =
        msg.kind !== 'complete'
        && msg.kind !== 'status'
        && msg.kind !== 'permission_request'
        && msg.kind !== 'permission_resolved'
        && msg.kind !== 'permission_cancelled';

      if (sid && shouldPersist) {
        sessionStore.appendRealtime(sid, msg as unknown as NormalizedMessage);
      }

      // A user message on the live stream is a steered message the agent just
      // read (the turn's own prompt is never echoed); the composer drops its
      // card if it is one of its own.
      if (sid && msg.kind === 'text' && msg.role === 'user' && typeof msg.id === 'string') {
        onSteerOutcome?.(sid, msg.id, 'delivered');
      }

      // --- UI side effects for specific kinds ---
      switch (msg.kind) {
        case 'complete': {
          // Flush any remaining streaming state for the session that ended.
          if (sid) {
            closeStreamedMessage(sid);
            // The composer's record of what it sent can no longer be refused.
            notifyRunSettled(sid, typeof msg.clientSendId === 'string' ? msg.clientSendId : undefined);
          }

          // `complete` is the unified terminal event — every provider run ends
          // with exactly one, regardless of success, failure, or abort. The
          // indicator derives from the processing map, so the entry changes
          // immediately and atomically: a turn that ended with tasks still
          // running leaves the session as background work — the CLI is held
          // open for them — and any other leaves it idle. An abort releases
          // the CLI and takes that work down with it.
          if (sid && !msg.aborted) {
            reportRemainingBackgroundWork(sid);
          } else {
            onSessionIdle?.(sid);
          }
          if (sid === activeViewSessionId) {
            // Codex async questions can still be answered when the turn ends.
            const remaining = pendingPermissionRequestsRef.current.filter((request) =>
              (request.context as { answerFormat?: string } | undefined)?.answerFormat === 'codex-async');
            pendingPermissionRequestsRef.current = remaining;
            setPendingPermissionRequests(remaining);
          }

          if (msg.aborted) {
            // Abort was requested — the complete event confirms it. No
            // further UI action is needed beyond clearing the entry above.
            break;
          }

          // Celebrate only successful runs (failed runs end with success: false).
          if (msg.success !== false) {
            showCompletionTitleIndicator();
            void playSessionNotification({ event: 'finished', sessionId: soundSessionId });
          }

          // The session id is stable for the whole conversation (allocated
          // before the first send), so the only follow-up is syncing the
          // viewed conversation with the now-persisted transcript.
          if (sid && sid === activeViewSessionId) {
            void requestLatestMessages(sid, isActiveRef.current);
          }

          break;
        }

        // 'error' is an informational message row, not a terminal event —
        // providers emit it for mid-run stderr output too. Run teardown is
        // always signalled by the unified 'complete' that follows.

        case 'permission_request': {
          if (!msg.requestId) break;
          const codexAsync = (msg.context as { answerFormat?: string } | undefined)?.answerFormat === 'codex-async';
          const previousPendingPermissionRequests = pendingPermissionRequestsRef.current;
          const existing = previousPendingPermissionRequests.find((request) => request.requestId === msg.requestId);
          if (!existing && isActionablePermissionRequest({ toolName: msg.toolName })) {
            void playSessionNotification({ event: 'attention', sessionId: soundSessionId });
          }

          if (sid === activeViewSessionId) {
            if (!existing || (codexAsync && typeof msg.seq !== 'number')) {
              const currentRequest = {
                requestId: msg.requestId as string,
                toolName: (msg.toolName as string) || 'UnknownTool',
                input: msg.input,
                context: msg.context,
                sessionId: sid || null,
                receivedAt: existing?.receivedAt ?? new Date(),
              };
              const nextPendingPermissionRequests = existing
                ? previousPendingPermissionRequests.map((request) => request === existing ? currentRequest : request)
                : [...previousPendingPermissionRequests, currentRequest];

              pendingPermissionRequestsRef.current = nextPendingPermissionRequests;
              setPendingPermissionRequests(nextPendingPermissionRequests);
            }
          }
          if (sid && !codexAsync) {
            onSessionProcessing?.(sid);
          }
          break;
        }

        // `permission_resolved` arrives when any client answers the prompt: it
        // retracts a replayed `permission_request` after a mid-run refresh and
        // clears the prompt in other tabs watching the same run.
        case 'permission_resolved':
        case 'permission_cancelled': {
          if (msg.requestId) clearAskQuestionDraft(msg.requestId as string);
          if (msg.requestId && sid === activeViewSessionId) {
            const nextPendingPermissionRequests = pendingPermissionRequestsRef.current.filter(
              (request: PendingPermissionRequest) => request.requestId !== msg.requestId,
            );

            pendingPermissionRequestsRef.current = nextPendingPermissionRequests;
            setPendingPermissionRequests(nextPendingPermissionRequests);
          }
          break;
        }

        case 'status': {
          if (msg.text === 'token_budget' && msg.tokenBudget) {
            // The counter shows the viewed session's context; budgets from
            // other concurrently running sessions must not overwrite it.
            if (sid === activeViewSessionId) {
              setTokenBudget(msg.tokenBudget as Record<string, unknown>);
            }
          } else if (msg.text && sid) {
            onSessionProcessing?.(sid, {
              statusText: msg.text as string,
              canInterrupt: msg.canInterrupt !== false,
            });
          }
          break;
        }

        case 'task_status': {
          // A task's notification, or the patch that killed it, can leave a
          // session that was only doing background work with nothing left
          // to do. A turn in flight is left alone: its `complete` reports.
          if (
            sid
            && (msg.event === 'notification' || msg.event === 'updated')
            && getSessionActivity?.(sid)?.background
          ) {
            reportRemainingBackgroundWork(sid);
          }
          // The notification carries only a summary; the task's actual result
          // is folded onto its card by the history reader, so a card that
          // just settled live shows it only after a sync — the same sync a
          // turn's `complete` triggers. Without it the result waited for a
          // manual reload.
          if (sid && sid === activeViewSessionId && msg.event === 'notification') {
            void requestLatestMessages(sid, isActiveRef.current);
          }
          break;
        }

        // text, tool_use, tool_result, thinking, task_notification
        // → already routed to store above, no UI side effects needed
        default:
          break;
      }
    };

    return subscribe(handleEvent);
  }, [
    subscribe,
    provider,
    selectedSession,
    currentSessionId,
    setTokenBudget,
    pendingPermissionRequests,
    setPendingPermissionRequests,
    streamTimersRef,
    accumulatedStreamsRef,
    lastSeqRef,
    statusCheckSentAtRef,
    onSessionProcessing,
    onSessionIdle,
    onSessionBackgroundWork,
    onSessionBackground,
    getSessionActivity,
    onWebSocketReconnect,
    requestLatestMessages,
    sessionStore,
    onSteerOutcome,
  ]);
}
