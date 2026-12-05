import { stat } from 'node:fs/promises';

/**
 * Fork-owned. Used by the Codex session synchronizer for a rollout's
 * `created_at` / `updated_at`.
 *
 * Codex on Windows appends to a rollout without moving its mtime — only the
 * ctime (Windows' ChangeTime) follows the writes — so there `updated_at` is the
 * later of the two. Elsewhere the mtime moves with every append, and the ctime
 * also moves on a chmod or rename, which is no new activity, so the mtime is
 * kept.
 */
export async function readCodexSessionTimestamps(
  filePath: string,
): Promise<{ createdAt?: string; updatedAt?: string }> {
  try {
    const fileStat = await stat(filePath);
    const updatedAtMs = process.platform === 'win32'
      ? Math.max(fileStat.mtimeMs, fileStat.ctimeMs)
      : fileStat.mtimeMs;
    return {
      createdAt: fileStat.birthtime.toISOString(),
      updatedAt: new Date(updatedAtMs).toISOString(),
    };
  } catch {
    return {};
  }
}
