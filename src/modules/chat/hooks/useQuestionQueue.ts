import { useState } from 'react';

import { MCP_ELICITATION_TOOL_NAME } from '@/shared/constants';
import type { PendingPermissionRequest } from '@/shared/types';

/** The groups of questions waiting for an answer, of which one is on screen. */
export type QuestionQueue = {
  current: PendingPermissionRequest | null;
  /** How many more there are besides the current one. */
  waitingCount: number;
  showNext: () => void;
};

/** A Codex question that Codex does not wait for; the input box stays usable beside it. */
export function isAsyncQuestion(request: PendingPermissionRequest): boolean {
  return (request.context as { answerFormat?: string } | undefined)?.answerFormat === 'codex-async';
}

/**
 * Whether a request is a panel that takes the person's answer: a question from
 * the agent, or an MCP server's request for input. One that asks nothing has no
 * panel to show and is left out, so that it holds up neither the others nor the
 * input box.
 */
export function isQuestionPanelRequest(request: PendingPermissionRequest): boolean {
  if (request.toolName === MCP_ELICITATION_TOOL_NAME) {
    return true;
  }
  const questions = (request.input as { questions?: unknown } | undefined)?.questions;
  return request.toolName === 'AskUserQuestion' && Array.isArray(questions) && questions.length > 0;
}

/**
 * Shows one group of questions at a time (fork). Used by ChatComposer, which
 * hands the result to the permission banner.
 *
 * The group on screen stays until it is answered, here or elsewhere, or until
 * the user asks for the next one: a group that arrives later never pushes it
 * out. Only then is the next one picked, and one the agent waits for goes
 * before one it does not.
 */
export function useQuestionQueue(pendingRequests: PendingPermissionRequest[]): QuestionQueue {
  // The request last shown. Kept by id, because a reconnect replaces every
  // request object; once it is gone from the list the next one is picked.
  const [shownId, setShownId] = useState<string | null>(null);

  const questions = pendingRequests.filter(isQuestionPanelRequest);
  const current = questions.find((request) => request.requestId === shownId)
    ?? questions.find((request) => !isAsyncQuestion(request))
    ?? questions[0]
    ?? null;
  // Remembered as soon as it is picked, or a later arrival could still be
  // picked over it.
  if (current && current.requestId !== shownId) {
    setShownId(current.requestId);
  }

  return {
    current,
    waitingCount: Math.max(questions.length - 1, 0),
    showNext: () => {
      const position = questions.findIndex((request) => request.requestId === current?.requestId);
      setShownId(questions[(position + 1) % questions.length]?.requestId ?? null);
    },
  };
}
