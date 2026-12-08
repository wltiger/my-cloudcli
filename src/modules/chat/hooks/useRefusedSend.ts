import { useCallback, useEffect, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import { readDraftText, writeDraftText } from '@/shared/chatDrafts';
import type {
  BackgroundSendChoice,
  ChatAttachment,
  ChatMessage,
  MarkSessionProcessing,
  QueuedDraft,
  QueuedSendOptions,
  SessionActivityMap,
} from '@/shared/types';
import { describeBackgroundTask, ownBackgroundTasks } from '@/modules/chat/utils/backgroundTasks';
import { subscribeBackgroundWorkRefused, subscribeCodexWriterRefused, subscribeRunSettled } from '@/modules/chat/utils/backgroundWorkRefusal';

/**
 * A sent message as the server received it, kept so a refusal can re-send it
 * (the same frame, now stopping the work) or queue it without uploading its
 * files again. `content` is what the user typed, `messageContent` what was
 * sent (a command's expansion, for instance).
 */
export type RefusableSend = {
  sessionId: string;
  clientSendId?: string;
  frameType: 'chat.send' | 'chat.edit-send';
  anchorId: string | null;
  content: string;
  messageContent: string;
  files: File[];
  uploadedAttachments: unknown[];
  options: QueuedSendOptions;
};

// A reload keeps this tab's send receipt. The server's result must match its id before it restores anything.
const codexSendKey = (sessionId: string) => `cloudcli:codex-send:${sessionId}`;

function readCodexSend(sessionId: string, clientSendId?: string): RefusableSend | null {
  if (!clientSendId) return null;
  try {
    const raw = sessionStorage.getItem(codexSendKey(sessionId));
    if (!raw) return null;
    const sent = JSON.parse(raw) as RefusableSend;
    return sent.clientSendId === clientSendId ? sent : null;
  } catch {
    return null;
  }
}

type RefusedSendComposer = {
  sessionKeyRef: MutableRefObject<string | null>;
  processingSessionsRef: MutableRefObject<SessionActivityMap | undefined>;
  draftScopeRef: MutableRefObject<string | null>;
  inputValueRef: MutableRefObject<string>;
  setInput: (value: string) => void;
  setAttachedFiles: (files: File[] | ((current: File[]) => File[])) => void;
  setEditingAnchorId: Dispatch<SetStateAction<string | null>>;
  askBeforeSendingOverBackgroundWork: (work: string[]) => Promise<BackgroundSendChoice>;
  askSideQuestionAndClear: (sessionId: string | null, text: string, scope?: string | null) => void;
  queueMessage: (draft: QueuedDraft, sessionKey: string | null, owner?: { submittedScope?: string | null }) => Promise<void>;
  onSessionProcessing?: MarkSessionProcessing;
  sendMessage: (message: unknown) => void;
  addMessage: (message: ChatMessage) => void;
};

// The composer shows a session's draft once the route names it, before that
// session is bound (upstream #1932), so "open" needs both to agree: otherwise
// a refusal for A, arriving while the route is already on B, lands in B.
const isOpenFor = (composer: RefusedSendComposer, sessionId: string): boolean => (
  composer.sessionKeyRef.current === sessionId && composer.draftScopeRef.current === sessionId
);

/**
 * Answers a send the server refused because the process holding the session's
 * background work could not take it (fork entry 31). This is the one place the
 * background-work dialog opens: the work is still running, and sending now
 * would stop it. The choice acts on the refused message itself, not through
 * the composer's submit — whose own view of the session (just marked
 * processing by the refused send) no longer says "background work".
 *
 * Used by chat's useChatComposerState, which records every send with
 * `recordSend`. The record lives until that run settles: a refusal always
 * arrives before its run's `complete`, and a later one belongs to someone
 * else's send.
 */
export function useRefusedSend(composer: RefusedSendComposer): { recordSend: (sent: RefusableSend) => void } {
  const { t } = useTranslation('chat');
  const lastSentRef = useRef<RefusableSend | null>(null);
  // The listeners below are subscribed once; they read the composer as it is
  // at the moment a refusal arrives.
  const composerRef = useRef(composer);
  useEffect(() => {
    composerRef.current = composer;
  });

  const answerRefusal = useCallback(async (sent: RefusableSend): Promise<void> => {
    const current = composerRef.current;
    if (!isOpenFor(current, sent.sessionId)) {
      // Not the open session: the words go back into that session's own draft
      // (its files cannot be kept there), and nothing is asked.
      const draft = readDraftText(sent.sessionId);
      writeDraftText(sent.sessionId, draft.trim() ? `${sent.content}\n\n${draft}` : sent.content);
      return;
    }

    // Back in the composer as it was sent — an edit still an edit.
    current.setInput(sent.content);
    current.inputValueRef.current = sent.content;
    current.setAttachedFiles(sent.files);
    current.setEditingAnchorId(sent.anchorId);

    const activity = current.processingSessionsRef.current?.get(sent.sessionId);
    const work = ownBackgroundTasks(activity?.tasks ?? []).map((task) => describeBackgroundTask(task, t));
    const choice = await current.askBeforeSendingOverBackgroundWork(work);
    // The dialog covers the page, but a back gesture can still move the route
    // while it is open. Files and the edit anchor are not kept per chat, so when
    // the composer no longer shows A, A's are taken back out of it; A's words
    // stay in A's own draft.
    const stillOpen = isOpenFor(current, sent.sessionId);
    if (!stillOpen) {
      current.setAttachedFiles((files) => files.filter((file) => !sent.files.includes(file)));
      current.setEditingAnchorId((anchorId) => (anchorId === sent.anchorId ? null : anchorId));
    }
    if (choice === 'cancel') {
      return;
    }
    if (choice === 'sideQuestion') {
      if (stillOpen) {
        current.setEditingAnchorId(null);
      }
      current.askSideQuestionAndClear(sent.sessionId, sent.content, sent.sessionId);
      return;
    }
    if (choice === 'queue') {
      if (sent.anchorId) {
        // A queued message is sent as a new turn at the end; it cannot replace
        // the message being edited. It stays in the composer, still an edit.
        current.addMessage({
          type: 'error',
          content: t('input.queue.editCannotQueue', {
            defaultValue: 'An edited message cannot be queued: send it once the background work has finished, or choose Send anyway.',
          }),
          timestamp: new Date(),
        });
        return;
      }
      // The message was put back into this composer above, so the queue clears
      // it from here, and on failure restores it once (fork entry 31).
      await current.queueMessage({
        content: sent.content,
        attachments: sent.files,
        uploadedAttachments: sent.uploadedAttachments,
        options: sent.options,
        waitFor: 'background',
      }, sent.sessionId, { submittedScope: sent.sessionId });
      return;
    }

    // Send anyway: the same frame again, now stopping the work first. The
    // message is already on screen from the first attempt, so no second echo.
    if (stillOpen) {
      current.setInput('');
      current.inputValueRef.current = '';
      current.setAttachedFiles([]);
      current.setEditingAnchorId(null);
      writeDraftText(sent.sessionId, '');
    } else if (readDraftText(sent.sessionId) === sent.content) {
      // The route moved on while the dialog was open: clear only A's own draft.
      writeDraftText(sent.sessionId, '');
    }
    current.onSessionProcessing?.(sent.sessionId, { statusText: null, canInterrupt: true });
    lastSentRef.current = sent;
    current.sendMessage({
      type: sent.frameType,
      sessionId: sent.sessionId,
      ...(sent.anchorId ? { anchorId: sent.anchorId } : {}),
      interruptBackground: true,
      content: sent.messageContent,
      options: {
        ...sent.options,
        attachments: sent.uploadedAttachments,
      },
    });
  }, [t]);

  useEffect(() => subscribeBackgroundWorkRefused((sessionId) => {
    const sent = lastSentRef.current;
    if (!sent || sent.sessionId !== sessionId) {
      return;
    }
    lastSentRef.current = null;
    void answerRefusal(sent);
  }), [answerRefusal]);

  useEffect(() => subscribeRunSettled((sessionId, clientSendId) => {
    if (lastSentRef.current?.sessionId === sessionId && lastSentRef.current.clientSendId === clientSendId) {
      lastSentRef.current = null;
    }
    if (readCodexSend(sessionId, clientSendId)) sessionStorage.removeItem(codexSendKey(sessionId));
  }), []);

  useEffect(() => subscribeCodexWriterRefused((sessionId, clientSendId) => {
    const inMemory = lastSentRef.current;
    const original = inMemory?.sessionId === sessionId && inMemory.clientSendId === clientSendId ? inMemory : null;
    const saved = readCodexSend(sessionId, clientSendId);
    const sent = original ?? saved;
    if (!sent) return;
    if (original) lastSentRef.current = null;
    if (saved) sessionStorage.removeItem(codexSendKey(sessionId));
    const current = composerRef.current;
    const selected = isOpenFor(current, sessionId);
    const laterText = selected ? current.inputValueRef.current : readDraftText(sessionId);
    const restored = [sent.content, laterText].filter((text) => text.trim()).join('\n\n');
    writeDraftText(sessionId, restored);
    if (!selected) return;
    current.setInput(restored);
    current.inputValueRef.current = restored;
    current.setAttachedFiles((files) => [...sent.files, ...files]);
    if (!laterText.trim()) current.setEditingAnchorId(sent.anchorId);
    if (!original && sent.uploadedAttachments.length > 0) {
      void Promise.allSettled((sent.uploadedAttachments as ChatAttachment[]).map(async ({ path, name, mimeType }) => {
        const storedName = path?.split(/[\\/]/).pop();
        if (!storedName) throw new Error('Missing attachment path');
        const response = await api.assets.file(storedName);
        if (!response.ok) throw new Error('Could not load attachment');
        const blob = await response.blob();
        return new File([blob], name || storedName, { type: mimeType || blob.type });
      })).then((results) => {
        const latest = composerRef.current;
        if (!isOpenFor(latest, sessionId) || lastSentRef.current?.sessionId === sessionId) return;
        latest.setAttachedFiles((files) => [...results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []), ...files]);
        if (results.some((result) => result.status === 'rejected')) {
          latest.addMessage({ type: 'error', content: t('input.attachmentRejected.restoreFailed', {
            defaultValue: 'Could not restore some attachments. Attach them again before resending.',
          }), timestamp: new Date() });
        }
      });
    }
  }), [t]);

  const recordSend = useCallback((sent: RefusableSend) => {
    lastSentRef.current = sent;
    if (sent.clientSendId) {
      try {
        sessionStorage.setItem(codexSendKey(sent.sessionId), JSON.stringify({ ...sent, files: [] }));
      } catch {
        // The live composer still has the files when browser storage is unavailable.
      }
    }
  }, []);

  return { recordSend };
}
