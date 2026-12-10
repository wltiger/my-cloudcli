import type { CompactionInfo, NormalizedMessage } from '@/shared/types.js';

/**
 * Fork-owned: a `/compact` is not shown as a user bubble, since the compaction
 * row is its record, and the focus of `/compact <focus>` is written on that
 * row the way a Codex compaction row writes it (`… · focus: <text>`), live and
 * after a reload alike.
 */

type Boundary = NormalizedMessage & { compact: CompactionInfo };

const isCompactCommand = (message: NormalizedMessage) =>
  message.isLocalCommand === true && message.commandName?.trim() === '/compact';

const isBoundary = (message: NormalizedMessage): message is Boundary => message.compact?.phase === 'done';

function writeFocus(boundary: Boundary, focus: string) {
  // Only a `/compact` makes a manual boundary.
  if (boundary.compact.trigger !== 'manual') return;
  boundary.compact = { ...boundary.compact, focus };
  boundary.content = `${boundary.content} · focus: ${focus}`;
}

/** The focus of a `/compact <focus>` prompt, or undefined for any other prompt. */
export function readClaudeCompactFocus(prompt: unknown): string | undefined {
  if (typeof prompt !== 'string') return undefined;
  return /^\/compact\s+([\s\S]+)$/.exec(prompt.trim())?.[1].trim() || undefined;
}

/**
 * Live, for the Claude runtime: drops a `/compact` command row should the
 * stream send one, and writes the focus of the turn's `/compact <focus>` on the
 * boundary it produces.
 */
export function applyClaudeCompactFocus(messages: NormalizedMessage[], focus: string | undefined): NormalizedMessage[] {
  return messages.filter((message) => {
    if (isCompactCommand(message)) return false;
    if (focus && isBoundary(message)) writeFocus(message, focus);
    return true;
  });
}

/**
 * History, for the Claude sessions reader: drops each `/compact` row and writes
 * its arguments as the focus of the boundary after it. The CLI stamps the
 * command with the time it was typed, so in time order it comes before the
 * boundary it produced; a user message in between means it produced none.
 */
export function foldClaudeCompactCommands(messages: NormalizedMessage[]): NormalizedMessage[] {
  let focus: string | undefined;
  return messages.filter((message) => {
    if (isCompactCommand(message)) {
      focus = message.commandArgs?.trim() || undefined;
      return false;
    }
    if (isBoundary(message)) {
      if (focus) writeFocus(message, focus);
      focus = undefined;
    } else if (message.kind === 'text' && message.role === 'user') {
      focus = undefined;
    }
    return true;
  });
}
