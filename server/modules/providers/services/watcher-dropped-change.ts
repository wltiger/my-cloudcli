import type { FSWatcher } from 'chokidar';

/**
 * Fork-owned: catches the file changes chokidar's polling watcher drops.
 *
 * When a poll sees a file's size or mtime move, chokidar still reports a
 * `change` only if the mtime moved or the atime is not after the mtime — its
 * guard against "only the access time changed" (`handler.js`, the listener in
 * `_handleFile`). Codex on Windows appends to a rollout without moving its
 * LastWriteTime (only the ChangeTime moves), and NTFS moves the access time
 * whenever anything reads the file more than an hour after the last update.
 * From then on every append was dropped: the session never re-synced, so its
 * fallback name and `updated_at` stayed at what the first sync saw.
 *
 * chokidar emits a `raw` event with both polls' stats before that guard, so the
 * watcher turns exactly the dropped case — size changed, mtime unchanged, atime
 * after mtime — back into a change. A change the guard lets through never
 * matches, so nothing is synchronized twice.
 */

type PolledStats = { size?: unknown; mtimeMs?: unknown; atimeMs?: unknown };

/** The dropped case, from one `raw` event. Exported for the tests' truth table. */
export function isDroppedPollingChange(event: string, details: unknown): boolean {
  if (event !== 'change' || typeof details !== 'object' || details === null) {
    return false;
  }

  const { curr, prev } = details as { curr?: PolledStats; prev?: PolledStats };
  if (!curr || !prev) {
    return false;
  }

  const { size, mtimeMs, atimeMs } = curr;
  return typeof size === 'number'
    && typeof mtimeMs === 'number'
    && typeof atimeMs === 'number'
    && size !== prev.size
    && mtimeMs === prev.mtimeMs
    && atimeMs > 0
    && atimeMs > mtimeMs;
}

/**
 * Used by the sessions watcher on every provider root (and by the tests on a
 * real chokidar watcher): calls `onChange` for each change chokidar drops.
 */
export function onDroppedPollingChange(watcher: FSWatcher, onChange: (filePath: string) => void): void {
  watcher.on('raw', (event: string, filePath: string, details: unknown) => {
    if (isDroppedPollingChange(event, details)) {
      onChange(filePath);
    }
  });
}
