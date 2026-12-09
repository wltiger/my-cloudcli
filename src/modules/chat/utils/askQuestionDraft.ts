/**
 * Fork-owned: what the user has entered in a question panel, kept in
 * localStorage per request id so switching sessions, reloading or closing the
 * tab does not throw it away. Cleared when the request is answered, skipped,
 * resolved elsewhere or cancelled; anything left over expires after 7 days.
 */

export type AskQuestionDraft = {
  step: number;
  selections: Record<number, string[]>;
  otherTexts: Record<number, string>;
  otherActive: Record<number, boolean>;
  notes: Record<number, string>;
};

const KEY_PREFIX = 'cloudcli:ask-question-draft:';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
let pruned = false;

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Drops drafts nobody came back to (a request that vanished with a server restart). */
function pruneExpired(store: Storage) {
  if (pruned) return;
  pruned = true;
  const now = Date.now();
  for (let index = store.length - 1; index >= 0; index -= 1) {
    const key = store.key(index);
    if (!key?.startsWith(KEY_PREFIX)) continue;
    try {
      const savedAt = Number(JSON.parse(store.getItem(key) ?? 'null')?.savedAt);
      if (!(savedAt > now - MAX_AGE_MS)) store.removeItem(key);
    } catch {
      store.removeItem(key);
    }
  }
}

export function loadAskQuestionDraft(requestId: string): AskQuestionDraft | null {
  const store = storage();
  if (!store) return null;
  pruneExpired(store);
  try {
    const saved = JSON.parse(store.getItem(KEY_PREFIX + requestId) ?? 'null');
    return saved && typeof saved === 'object' ? (saved.draft as AskQuestionDraft) : null;
  } catch {
    return null;
  }
}

/** Saves the draft, or removes it once nothing is entered any more. */
export function saveAskQuestionDraft(requestId: string, draft: AskQuestionDraft) {
  const store = storage();
  if (!store) return;
  const empty = Object.values(draft.selections).every((labels) => labels.length === 0)
    && Object.values(draft.otherTexts).every((text) => !text.trim())
    && Object.values(draft.notes).every((text) => !text.trim());
  try {
    if (empty) store.removeItem(KEY_PREFIX + requestId);
    else store.setItem(KEY_PREFIX + requestId, JSON.stringify({ savedAt: Date.now(), draft }));
  } catch {
    // A full or blocked storage only costs the draft.
  }
}

export function clearAskQuestionDraft(requestId: string) {
  try {
    storage()?.removeItem(KEY_PREFIX + requestId);
  } catch {
    // Nothing to clear.
  }
}
