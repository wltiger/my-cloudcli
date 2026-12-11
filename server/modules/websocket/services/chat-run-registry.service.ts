import { sessionsDb } from '@/modules/database/index.js';
import { broadcastBackgroundWork } from '@/modules/websocket/services/background-work-broadcast.service.js';
import { ChatSessionWriter } from '@/modules/websocket/services/chat-session-writer.service.js';
import { broadcastSessionUpserted } from '@/modules/websocket/services/session-upsert-broadcast.service.js';
import { WS_OPEN_STATE } from '@/modules/websocket/services/websocket-state.service.js';
import type {
  LLMProvider,
  NormalizedMessage,
  RealtimeClientConnection,
} from '@/shared/types.js';

type ChatRunStatus = 'running' | 'completed';

/**
 * One live (or recently finished) provider run for a single app session.
 *
 * State notes — why each mutable field is essential:
 * - `providerSessionId`: the provider-native id captured mid-run. The abort
 *   handler needs it to address the provider runtime, and the DB mapping is
 *   written from it so history/resume work after the run.
 * - `status`: drives `chat_subscribed.isProcessing`, prevents double sends
 *   into the same session, and guards the synthetic-complete fallback in the
 *   chat handler (only emitted when a runtime died without completing).
 * - `lastSeq` / `events`: the per-run event log. Every live event gets a
 *   monotonically increasing `seq` and is buffered so a reconnecting client
 *   can replay exactly the events it missed via `chat.subscribe`.
 */
type ChatRun = {
  appSessionId: string;
  provider: LLMProvider;
  providerSessionId: string | null;
  /**
   * Set when this run replaces the session's provider session instead of
   * continuing it (an edit of the very first prompt). The row moves only once
   * the new session announces itself, so a run that dies first leaves the
   * conversation where it was.
   */
  replacesProviderSession: boolean;
  status: ChatRunStatus;
  lastSeq: number;
  events: NormalizedMessage[];
  writer: ChatSessionWriter;
  startedAt: number;
  completedAt: number | null;
  /**
   * Set when the Claude runtime refused this run's prompt because the process
   * holding the session's background work could not take it (fork entry 29).
   * Read by a send nobody watches — a queued or scheduled message — which
   * otherwise could not tell a refusal from a turn that went through.
   */
  refusedBackgroundWork: boolean;
  /** Codex refused to acquire the writer before any input was sent. */
  codexThreadBusy: boolean;
  /** Originating browser send to identify the result after a reconnect. */
  clientSendId?: string;
};

/**
 * How long a completed run stays available for replay. Covers the window
 * between a run finishing and the client refreshing history over REST (for
 * example when the browser tab was asleep while the run completed).
 */
const COMPLETED_RUN_RETENTION_MS = 5 * 60 * 1000;

/**
 * Upper bound on buffered events per run so a very long tool-heavy run cannot
 * grow memory unbounded. When exceeded, the oldest events are dropped —
 * a reconnecting client whose `lastSeq` predates the buffer falls back to a
 * REST history refresh, which is always the authoritative source.
 */
const MAX_BUFFERED_EVENTS_PER_RUN = 5000;

/**
 * Active and recently-completed runs keyed by app session id.
 *
 * This map is the single in-memory source of truth for "is something running
 * for this session" — the chat websocket handler, abort path, and subscribe
 * path all consult it instead of asking each provider runtime individually.
 */
const runs = new Map<string, ChatRun>();

// Receipts outlive the run slot so a new queued turn cannot hide a refusal from a reloaded tab.
const codexSendResults = new Map<string, Map<string, boolean>>();

/**
 * Every socket that has subscribed to a session, kept per session for as long
 * as the socket stays open (fork entry 31). A tab attaches to a run only when
 * it subscribes, so a run started later — a queued or scheduled message the
 * server sends, or a turn another tab started — would otherwise reach it only
 * after a reload. Each new run starts with this audience. Closed sockets are
 * dropped whenever a session's watchers are read.
 */
const sessionWatchers = new Map<string, Set<RealtimeClientConnection>>();

function watchersOf(appSessionId: string): RealtimeClientConnection[] {
  const watchers = sessionWatchers.get(appSessionId);
  if (!watchers) {
    return [];
  }
  for (const connection of watchers) {
    if (connection.readyState !== WS_OPEN_STATE) {
      watchers.delete(connection);
    }
  }
  return [...watchers];
}

/**
 * Sessions whose provider process is still holding work that would die with it —
 * a backgrounded shell command, a subagent still going — keyed by app session id.
 *
 * Deliberately a second, independent state rather than another `ChatRunStatus`
 * value, and deliberately keyed by session rather than stored on a run:
 *
 * - As a status value it would silently change what "running" means for every
 *   existing consumer, starting with `startRun`'s own busy guard and the
 *   scheduled-message dispatcher — and blocking a prompt is exactly what kills
 *   the work, because the provider runtime can only keep the process alive by
 *   being handed the next prompt (it reuses the held process for it).
 * - As a field on a run it would not survive: the work outlives the turn that
 *   started it, that run is evicted minutes later, and the follow-up prompt gets
 *   a run of its own.
 *
 * Nothing in this file reads it. It exists so the UI can show the hold, keep
 * Stop available through it, and keep refreshing the transcript the background
 * work is still writing to — never to make a session unavailable.
 */
const backgroundWorkSessions = new Set<string>();

/**
 * Answers whether a completed run must stay registered a while longer. Set by
 * the composition root to the provider runtimes' background-work check: a
 * session whose turn ended but whose agents, workflows or commands are still
 * running keeps sending live events through this run's writer, and a tab that
 * subscribes meanwhile needs the run to attach to.
 */
let retainCompletedRun: (appSessionId: string) => boolean = () => false;

/**
 * Schedules one run's eviction. The timer is bound to the run it was armed
 * for: a later run can take the session's slot while this one's retention —
 * re-armed for as long as the guard holds — is still pending, and firing on
 * the slot alone would evict that newer run early.
 */
function evictRunLater(run: ChatRun): void {
  const timer = setTimeout(() => {
    if (runs.get(run.appSessionId) !== run || run.status !== 'completed') {
      return;
    }
    if (retainCompletedRun(run.appSessionId)) {
      evictRunLater(run);
      return;
    }
    runs.delete(run.appSessionId);
  }, COMPLETED_RUN_RETENTION_MS);

  // Never keep the process alive just to evict a buffered run.
  timer.unref?.();
}

/**
 * Decorates one outbound live event for a run and records it in the event log.
 *
 * Responsibilities:
 * 1. Remap `sessionId` (and `actualSessionId` on `complete`) to the stable
 *    app session id — provider-native ids never leave the backend.
 * 2. Assign the next `seq` so clients can detect/replay gaps.
 * 3. Buffer the event for `chat.subscribe` replay.
 * 4. Flip the run to `completed` when the terminal `complete` event passes by.
 */
function decorateAndRecordEvent(run: ChatRun, message: NormalizedMessage): NormalizedMessage | null {
  // Exactly-one-complete contract: when a run is aborted the chat handler
  // emits the terminal `complete` immediately, but the killed runtime may
  // still emit its own `complete` from its exit handler moments later.
  // Whichever arrives first wins; the duplicate is dropped here.
  if (message.kind === 'complete' && run.status === 'completed') {
    return null;
  }

  if (message.kind === 'error' && (message as { code?: unknown }).code === 'background_work_not_kept') {
    run.refusedBackgroundWork = true;
  }
  if (message.kind === 'error' && (message as { code?: unknown }).code === 'codex_thread_busy') {
    run.codexThreadBusy = true;
  }

  run.lastSeq += 1;

  const outbound: NormalizedMessage = {
    ...message,
    sessionId: run.appSessionId,
    seq: run.lastSeq,
    ...(run.clientSendId && (message.kind === 'complete' || (message.kind === 'error' && run.codexThreadBusy))
      ? { clientSendId: run.clientSendId }
      : {}),
  };

  if (message.kind === 'complete') {
    // The provider may report its own id here; the frontend only ever knows
    // the app id, so the "actual" id is by definition the app id as well.
    outbound.actualSessionId = run.appSessionId;
    run.status = 'completed';
    run.completedAt = Date.now();
    if (run.clientSendId) {
      const clientSendId = run.clientSendId;
      const receipts = codexSendResults.get(run.appSessionId) ?? new Map<string, boolean>();
      codexSendResults.set(run.appSessionId, receipts);
      receipts.set(clientSendId, run.codexThreadBusy);
      setTimeout(() => {
        receipts.delete(clientSendId);
        if (receipts.size === 0 && codexSendResults.get(run.appSessionId) === receipts) codexSendResults.delete(run.appSessionId);
      }, COMPLETED_RUN_RETENTION_MS).unref?.();
    }
    evictRunLater(run);
    notifyRunSettled(run.appSessionId);
  }

  run.events.push(outbound);
  if (run.events.length > MAX_BUFFERED_EVENTS_PER_RUN) {
    run.events.splice(0, run.events.length - MAX_BUFFERED_EVENTS_PER_RUN);
  }

  return outbound;
}

/**
 * Fired when a run reaches its terminal `complete` and the session goes idle.
 *
 * The queued-message dispatcher subscribes so a message the user queued during
 * a turn is sent as soon as that turn ends, instead of waiting for the next
 * poll. Listeners run on a microtask so a throwing subscriber cannot break the
 * event that settled the run.
 */
const settledListeners = new Set<(appSessionId: string) => void>();

export function onRunSettled(listener: (appSessionId: string) => void): () => void {
  settledListeners.add(listener);
  return () => {
    settledListeners.delete(listener);
  };
}

function notifyRunSettled(appSessionId: string): void {
  for (const listener of settledListeners) {
    queueMicrotask(() => {
      // Unsubscribed between the settle and this microtask: stay quiet.
      if (!settledListeners.has(listener)) {
        return;
      }
      try {
        listener(appSessionId);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        console.error('[ChatRunRegistry] run-settled listener failed', { error: message });
      }
    });
  }
}

/**
 * Records the provider-native session id for a run and persists the
 * app-id-to-provider-id mapping so history fetches and future resumes can
 * address the provider transcript.
 *
 * Called from the gateway writer when the runtime either calls
 * `setSessionId(...)` or emits its `session_created` event — whichever
 * happens first wins; later calls with the same id are no-ops.
 */
function recordProviderSessionId(run: ChatRun, providerSessionId: string): void {
  if (!providerSessionId || run.providerSessionId === providerSessionId) {
    return;
  }

  run.providerSessionId = providerSessionId;

  try {
    if (run.replacesProviderSession) {
      sessionsDb.replaceProviderSession(run.appSessionId, providerSessionId);
    } else {
      sessionsDb.assignProviderSessionId(run.appSessionId, providerSessionId);
    }
    void broadcastSessionUpserted(run.appSessionId).catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[ChatRunRegistry] Failed to broadcast canonical session mapping', {
        appSessionId: run.appSessionId,
        providerSessionId,
        error: message,
      });
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[ChatRunRegistry] Failed to persist provider session id mapping', {
      appSessionId: run.appSessionId,
      providerSessionId,
      error: message,
    });
  }
}

/**
 * Registry of live provider runs keyed by the stable app session id.
 *
 * The registry is what makes the websocket protocol provider-independent:
 * every run gets a `ChatSessionWriter` that remaps provider-native session
 * ids to the app id, assigns `seq` numbers, and buffers events for replay —
 * regardless of which provider runtime produced them.
 */
export const chatRunRegistry = {
  /** Installs the check that keeps a completed run registered while its session still has background work. */
  setRetentionGuard(guard: (appSessionId: string) => boolean): void {
    retainCompletedRun = guard;
  },

  /**
   * Starts tracking a run and returns it, or `null` when a run is already in
   * progress for the session (callers must reject the duplicate send).
   */
  startRun(input: {
    appSessionId: string;
    provider: LLMProvider;
    providerSessionId: string | null;
    /**
     * The socket that asked for this run, or `null` for one nobody is watching
     * — a scheduled message fires with no browser attached. The writer's event
     * buffer still records everything, so a client that subscribes later
     * replays the run from its start.
     */
    connection: RealtimeClientConnection | null;
    userId: string | number | null;
    clientSendId?: string;
  }): ChatRun | null {
    // Turn-in-flight only, on purpose. A session whose previous turn left
    // background work behind is admitted like any other: the provider runtime
    // hands that prompt to the process it is already holding open, which is both
    // what keeps the work alive and what the CLI itself reads as "there is more
    // to do, do not sweep". Refusing here would be the one thing that cannot
    // work.
    const existing = runs.get(input.appSessionId);
    if (existing && existing.status === 'running') {
      return null;
    }

    const run: ChatRun = {
      appSessionId: input.appSessionId,
      provider: input.provider,
      providerSessionId: input.providerSessionId,
      replacesProviderSession: false,
      status: 'running',
      lastSeq: 0,
      events: [],
      writer: null as unknown as ChatSessionWriter,
      startedAt: Date.now(),
      completedAt: null,
      refusedBackgroundWork: false,
      codexThreadBusy: false,
      clientSendId: input.clientSendId,
    };

    run.writer = new ChatSessionWriter({
      connection: input.connection,
      userId: input.userId,
      provider: input.provider,
      providerSessionId: input.providerSessionId,
      onProviderSessionId: (providerSessionId) => {
        recordProviderSessionId(run, providerSessionId);
      },
      decorateOutboundEvent: (message) => decorateAndRecordEvent(run, message),
    });

    // Every tab watching this session watches the new run too (fork entry 31).
    if (input.connection) {
      chatRunRegistry.watchSession(input.appSessionId, input.connection);
    }
    for (const connection of watchersOf(input.appSessionId)) {
      run.writer.updateWebSocket(connection);
    }

    runs.set(input.appSessionId, run);
    return run;
  },

  getRun(appSessionId: string): ChatRun | undefined {
    return runs.get(appSessionId);
  },

  /**
   * Whether a turn is producing output right now — and nothing else.
   *
   * Every caller that uses this to decide "may a prompt go in?" depends on it
   * staying that narrow; see `backgroundWorkSessions` for the state that must
   * not be folded in here.
   */
  isProcessing(appSessionId: string): boolean {
    return runs.get(appSessionId)?.status === 'running';
  },

  /**
   * Records whether a session still holds work that would die with its provider
   * process, and announces the change to every connected client.
   *
   * Called by the provider runtime as it parks a process for outstanding work
   * and again when that process is released (an ordinary turn end, an explicit
   * Stop, the idle ceiling, a superseding run).
   */
  setBackgroundWorkOutstanding(appSessionId: string, outstanding: boolean): void {
    if (!appSessionId || backgroundWorkSessions.has(appSessionId) === outstanding) {
      return;
    }

    if (outstanding) {
      backgroundWorkSessions.add(appSessionId);
    } else {
      backgroundWorkSessions.delete(appSessionId);
    }

    broadcastBackgroundWork(appSessionId, outstanding);
  },

  /**
   * Whether a session holds work that outlives its turn. Independent of
   * `isProcessing`: both, either, or neither can be true at a given moment.
   */
  hasBackgroundWorkOutstanding(appSessionId: string): boolean {
    return backgroundWorkSessions.has(appSessionId);
  },

  listRunningRuns(): Array<{
    sessionId: string;
    provider: LLMProvider;
    startedAt: number;
    lastSeq: number;
  }> {
    return Array.from(runs.values())
      .filter((run) => run.status === 'running')
      .map((run) => ({
        sessionId: run.appSessionId,
        provider: run.provider,
        startedAt: run.startedAt,
        lastSeq: run.lastSeq,
      }));
  },

  /**
   * Adds a websocket connection to a run's live audience.
   *
   * This is the generic replacement for the Claude-only writer reconnect:
   * after a page refresh the new socket subscribes and immediately starts
   * receiving the still-running stream, for every provider.
   *
   * Subscribing does not take the stream away from sockets that were already
   * watching — a session open in two places stays live in both, and the
   * refreshed tab's abandoned socket is dropped when the next event finds it
   * closed. Replay stays per-connection because each client sends its own
   * `lastSeq` with `chat.subscribe`.
   */
  attachConnection(appSessionId: string, connection: RealtimeClientConnection): boolean {
    chatRunRegistry.watchSession(appSessionId, connection);
    const run = runs.get(appSessionId);
    if (!run) {
      return false;
    }

    run.writer.updateWebSocket(connection);
    return true;
  },

  /**
   * Returns buffered events with `seq` greater than `afterSeq` for replay.
   *
   * An empty array with `run.lastSeq > afterSeq` not covered by the buffer
   * means the buffer was truncated; the client should refresh over REST.
   */
  replayEvents(appSessionId: string, afterSeq: number): NormalizedMessage[] {
    const run = runs.get(appSessionId);
    if (!run) {
      return [];
    }

    return run.events.filter((event) => typeof event.seq === 'number' && event.seq > afterSeq);
  },

  /**
   * Emits a synthetic terminal `complete` if (and only if) the run is still
   * marked running. Used when a provider runtime throws or resolves without
   * having produced its own terminal event, and by the abort path.
   */
  completeRun(appSessionId: string, opts: { exitCode: number; aborted?: boolean }): void {
    const run = runs.get(appSessionId);
    if (!run || run.status !== 'running') {
      return;
    }

    run.writer.sendComplete(opts);
  },

  /**
   * Safety-net variant of `completeRun` scoped to one specific run: a no-op
   * unless `run` is still the session's current, running run. A runtime
   * promise can resolve after its own `complete` already streamed AND a new
   * run has replaced it in the registry (a queued message sends within
   * milliseconds of the previous turn ending) — the session-keyed
   * `completeRun` would terminate that newer run.
   */
  completeRunIfCurrent(run: ChatRun, opts: { exitCode: number; aborted?: boolean }): void {
    if (runs.get(run.appSessionId) !== run || run.status !== 'running') {
      return;
    }

    run.writer.sendComplete(opts);
  },

  /**
   * Test-only escape hatch: clears every tracked run.
   */
  /**
   * Records that a socket watches a session, so every later run of it reaches
   * the socket live (fork entry 31). Called on `chat.subscribe`, whether or not
   * a run is going.
   */
  watchSession(appSessionId: string, connection: RealtimeClientConnection): void {
    let watchers = sessionWatchers.get(appSessionId);
    if (!watchers) {
      watchers = new Set();
      sessionWatchers.set(appSessionId, watchers);
    }
    watchers.add(connection);
  },

  /** Sends session-scoped updates from the chat gateway even after the original run has been evicted. */
  publishToSession(appSessionId: string, event: NormalizedMessage): void {
    const payload = JSON.stringify({ ...event, sessionId: appSessionId });
    for (const connection of watchersOf(appSessionId)) connection.send(payload);
  },

  /** Supplies recent Codex send receipts to chat subscribers after a reload. */
  getCodexSendResults(appSessionId: string): Array<{ clientSendId: string; refused: boolean }> {
    return Array.from(codexSendResults.get(appSessionId) ?? [], ([clientSendId, refused]) => ({ clientSendId, refused }));
  },

  clearAll(): void {
    runs.clear();
    sessionWatchers.clear();
    backgroundWorkSessions.clear();
    codexSendResults.clear();
  },
};
