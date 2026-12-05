import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { sessionsDb } from '@/modules/database/index.js';
import { withAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import { normalizeSessionName } from '@/shared/utils.js';

/**
 * Fork-owned: Codex's own thread names are the session titles, as `agy`'s
 * annotation titles are for Antigravity (fork-customizations #36).
 *
 * Codex keeps a thread's name in `~/.codex/session_index.jsonl` — appended on
 * every rename (its TUI, VS Code, app-server `thread/name/set`), so a thread
 * can have several lines and the last one is current. A rename never touches
 * the thread's rollout under `sessions/`, so the watcher also watches this
 * file, and every name in it is applied to the CloudCLI row of its thread,
 * replacing whatever the row had. A CloudCLI rename is written back through
 * `thread/name/set`, so the two sides agree and the latest rename wins.
 *
 * The index is read synchronously right before its names are written to the
 * database, with no `await` in between. A rollout sync and an index sync can
 * run at the same time (VS Code names a thread about a second after the turn
 * ends), and a name read before an `await` could otherwise overwrite a newer
 * one written while it waited.
 */

const UNTITLED_CODEX_SESSION = 'Untitled Codex Session';
const SESSION_INDEX_FILE_NAME = 'session_index.jsonl';

/** Used by the sessions watcher to watch the index. Resolved per call, so tests can point the home directory elsewhere. */
export function getCodexSessionIndexPath(): string {
  return path.join(os.homedir(), '.codex', SESSION_INDEX_FILE_NAME);
}

/** Used by the Codex session synchronizer to tell the name index from a thread's rollout. */
export function isCodexSessionIndexPath(filePath: string): boolean {
  return path.basename(filePath) === SESSION_INDEX_FILE_NAME;
}

/**
 * Thread id → current name. The last line of a thread wins; unreadable lines
 * are skipped; a missing index is an empty map. Exported for the tests.
 */
export function readCodexThreadNames(): Map<string, string> {
  const names = new Map<string, string>();
  let content: string;
  try {
    content = readFileSync(getCodexSessionIndexPath(), 'utf8');
  } catch {
    return names;
  }

  for (const line of content.split(/\r?\n/)) {
    if (!line.trim()) {
      continue;
    }
    try {
      const record = JSON.parse(line) as { id?: unknown; thread_name?: unknown };
      if (typeof record.id === 'string' && typeof record.thread_name === 'string' && record.thread_name.trim()) {
        names.set(record.id, record.thread_name);
      }
    } catch {
      // A line Codex is still writing, or one that is not ours to read.
    }
  }
  return names;
}

/**
 * Gives the CloudCLI row of one Codex thread that thread's name. Returns the
 * row's app session id when the name changed, null otherwise. Only rows that
 * already exist are renamed, and a thread a session was edited off is left
 * alone. Names are compared normalized, so a name longer than the sidebar
 * keeps is not rewritten on every scan.
 */
function applyCodexThreadName(threadId: string, name: string): string | null {
  if (sessionsDb.isProviderSessionSuperseded(threadId, 'codex')) {
    return null;
  }

  const row = sessionsDb.getSessionByProviderSessionId(threadId) ?? sessionsDb.getSessionById(threadId);
  if (!row || row.provider !== 'codex') {
    return null;
  }

  const nextName = normalizeSessionName(name, UNTITLED_CODEX_SESSION);
  if (row.custom_name && normalizeSessionName(row.custom_name, UNTITLED_CODEX_SESSION) === nextName) {
    return null;
  }

  sessionsDb.updateSessionCustomName(row.session_id, nextName);
  return row.session_id;
}

/**
 * Used by the Codex session synchronizer after a full scan and when the index
 * itself changed: applies every current name. Returns the app session ids of
 * the rows that changed, in index order.
 */
export function applyCurrentCodexThreadNames(): string[] {
  const changed: string[] = [];
  for (const [threadId, name] of readCodexThreadNames()) {
    const sessionId = applyCodexThreadName(threadId, name);
    if (sessionId) {
      changed.push(sessionId);
    }
  }
  return changed;
}

/**
 * Used by the Codex session synchronizer right after it upserts one thread's
 * row: that row's stored name (or the name the upsert kept, for a row CloudCLI
 * created) gives way to the thread's current Codex name, when there is one.
 */
export function applyCurrentCodexThreadName(threadId: string): void {
  const name = readCodexThreadNames().get(threadId);
  if (name) {
    applyCodexThreadName(threadId, name);
  }
}

/** Write-backs run one at a time, so two quick renames reach Codex in the order they were made. */
let writeBackQueue: Promise<void> = Promise.resolve();

/**
 * Used by the Codex sessions provider (`writeSessionTitle`) to write a
 * CloudCLI rename back to Codex, in the background. A failure is only a
 * warning: the row is already renamed, and Codex's name wins again at the next
 * sync — the same contract as Antigravity's write-back.
 */
export function setCodexThreadName(threadId: string, name: string): void {
  writeBackQueue = writeBackQueue
    .then(() => withAppServer(({ call }) => call('thread/name/set', { threadId, name })))
    .then(
      () => undefined,
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        console.warn('[codex] Could not write the session name to Codex:', message);
      },
    );
}
