import { stat } from 'node:fs/promises';

/**
 * Fork-owned: a Codex rollout's timestamps. Codex on Windows appends to the
 * rollout without moving its mtime — only the ctime (Windows' ChangeTime)
 * follows the writes — so `updated_at` is the later of the two. Elsewhere the
 * ctime moves with every write too, so the later one is the same instant.
 */
export async function readCodexSessionTimestamps(
  filePath: string,
): Promise<{ createdAt?: string; updatedAt?: string }> {
  try {
    const fileStat = await stat(filePath);
    return {
      createdAt: fileStat.birthtime.toISOString(),
      updatedAt: new Date(Math.max(fileStat.mtimeMs, fileStat.ctimeMs)).toISOString(),
    };
  } catch {
    return {};
  }
}
