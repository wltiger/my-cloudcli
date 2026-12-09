import { useEffect, useState } from 'react';

import type { Question } from '@/shared/types';
import { loadAskQuestionDraft, saveAskQuestionDraft } from '@/modules/chat/utils/askQuestionDraft';

type PanelState = {
  step: number;
  selections: Map<number, Set<string>>;
  otherTexts: Map<number, string>;
  otherActive: Map<number, boolean>;
  notes: Map<number, string>;
};

const toMap = <T,>(record: Record<number, T> | undefined) =>
  new Map(Object.entries(record ?? {}).map(([step, value]) => [Number(step), value]));

/**
 * Fork-owned: the question panel's saved draft, read once when the panel
 * mounts, as the panel's initial state. A secret question's typed text and
 * notes are never saved, so they never come back.
 */
export function useAskQuestionDraft(requestId: string) {
  const [draft] = useState(() => loadAskQuestionDraft(requestId));
  return {
    hasDraft: draft !== null,
    step: draft?.step ?? 0,
    selections: () => new Map([...toMap(draft?.selections)].map(([step, labels]) => [step, new Set(labels)])),
    otherTexts: () => toMap(draft?.otherTexts),
    otherActive: () => toMap(draft?.otherActive),
    notes: draft?.notes,
  };
}

/** Saves what the panel holds whenever it changes. */
export function useSaveAskQuestionDraft(requestId: string, questions: Question[], state: PanelState) {
  const { step, selections, otherTexts, otherActive, notes } = state;
  useEffect(() => {
    const open = (index: number) => !questions[index]?.secret;
    const record = <T, R>(map: Map<number, T>, keep: (index: number) => boolean, value: (entry: T) => R) =>
      Object.fromEntries([...map].filter(([index]) => keep(index)).map(([index, entry]) => [index, value(entry)]));
    saveAskQuestionDraft(requestId, {
      step,
      selections: record(selections, () => true, (labels) => [...labels]),
      otherTexts: record(otherTexts, open, (text) => text),
      otherActive: record(otherActive, () => true, (active) => active),
      notes: record(notes, open, (text) => text),
    });
  }, [requestId, questions, step, selections, otherTexts, otherActive, notes]);
}
