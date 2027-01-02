import React, { useState, useCallback, useRef, useEffect, useContext } from 'react';
import { useTranslation } from 'react-i18next';

import type { PermissionPanelProps,Question } from '@/shared/types';
import { useChatFontClasses } from '@/shared/hooks/useChatTypography';
import { FullscreenSurface, FullscreenToggleButton } from '@/shared/ui';
import { AskQuestionNotesField } from '@/modules/chat/tools/InteractiveRenderers/AskQuestionNotesField';
import { useAskQuestionNotes } from '@/modules/chat/hooks/useAskQuestionNotes';
import { useAskQuestionDraft, useSaveAskQuestionDraft } from '@/modules/chat/hooks/useAskQuestionDraft';
import { clearAskQuestionDraft } from '@/modules/chat/utils/askQuestionDraft';
import { AskQuestionSecretField } from '@/modules/chat/tools/InteractiveRenderers/AskQuestionSecretField';
import { AskQuestionText } from '@/modules/chat/tools/InteractiveRenderers/AskQuestionText';
import { QuestionOfflineNotice } from '@/modules/chat/tools/InteractiveRenderers/QuestionOfflineNotice';
import { QuestionPanelStateContext } from '@/modules/chat/tools/InteractiveRenderers/questionPanelStateContext';
import { QuestionPanelUsageContext } from '@/modules/chat/tools/InteractiveRenderers/questionPanelUsageContext';

/** Stable fallback so the memoized handlers below are not invalidated on every
 *  render by a fresh `[]` literal when a request carries no questions. */
const NO_QUESTIONS: Question[] = [];

/**
 * Where the "Other" field stops growing and starts scrolling: roughly five
 * lines at the option font. Beyond that, a long answer would push the panel
 * — and the composer below it — off a small screen.
 */
const OTHER_FIELD_MAX_HEIGHT_PX = 120;

/**
 * Whether a request wants its answers as one list of picked labels per
 * question (OpenCode's question tool) instead of Claude's answer strings keyed
 * by question text. Such a request is also dismissed rather than skipped.
 */
const wantsLabelLists = (context: unknown): boolean =>
  Boolean(context && typeof context === 'object'
    && (context as Record<string, unknown>).answerFormat === 'label-lists');

/**
 * Registered by chat's PermissionRequestsBanner as the permission panel for
 * AskUserQuestion requests, so the user answers the model's questions inline.
 */
export const AskUserQuestionPanel: React.FC<PermissionPanelProps> = ({
  request,
  agentLabel,
  onDecision,
  sessionTitle,
}) => {
  const { t } = useTranslation();
  // The composer's token usage button, shown in the footer (fork).
  const tokenUsage = useContext(QuestionPanelUsageContext);
  // Whether another group of questions is on screen, and whether the connection is down (fork).
  const { isShown, isOffline } = useContext(QuestionPanelStateContext);
  const input = request.input as { questions?: Question[] } | undefined;
  const questions: Question[] = input?.questions ?? NO_QUESTIONS;
  // Only the inline sizes follow the reader's level. Fullscreen keeps its own,
  // larger set — it has the room, and every inline level stays below it so
  // inline can never end up bigger than fullscreen.
  const fontClasses = useChatFontClasses();
  const answerContext = request.context as {
    answerFormat?: string; answerState?: 'submitting' | 'uncertain'; answerError?: string;
    answerDraft?: { answer: string; notes?: string }[];
  } | undefined;
  const isCodexAsync = answerContext?.answerFormat === 'codex-async';
  // Codex questions answer by position and take notes as annotations (fork).
  const isCodex = isCodexAsync || answerContext?.answerFormat === 'codex-sync';
  const sending = isCodexAsync && answerContext?.answerState === 'submitting';
  const cannotSkip = isOffline || sending;
  const cannotSubmit = isOffline || sending || (isCodexAsync && answerContext?.answerState === 'uncertain');
  const answersAsLabelLists = isCodex || wantsLabelLists(request.context);

  // What the user entered before a session switch or reload (fork).
  const savedDraft = useAskQuestionDraft(request.requestId);
  const [currentStep, setCurrentStep] = useState(savedDraft.step);
  const [selections, setSelections] = useState<Map<number, Set<string>>>(savedDraft.selections);
  const [otherTexts, setOtherTexts] = useState<Map<number, string>>(savedDraft.otherTexts);
  const [otherActive, setOtherActive] = useState<Map<number, boolean>>(savedDraft.otherActive);
  const [mounted, setMounted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Fullscreen would cover the group of questions that is on screen instead (fork).
  if (isFullscreen && !isShown) {
    setIsFullscreen(false);
  }
  const answerDraft = isCodexAsync ? answerContext?.answerDraft : undefined;
  const draftKey = answerDraft ? JSON.stringify(answerDraft) : undefined;
  // Apply each saved answer once so a duplicate server update cannot overwrite new edits.
  // The browser's own draft is newer than the server's, so it wins when both exist.
  const [loadedAnswerDraft, setLoadedAnswerDraft] = useState<string | undefined>(savedDraft.hasDraft ? draftKey : undefined);
  const textOnly = isCodex && questions[currentStep]?.options.length === 0;

  const containerRef = useRef<HTMLDivElement>(null);
  const otherInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    requestAnimationFrame(() => setMounted(true));
  }, []);

  // Focus the container for keyboard events when step changes. Toggling
  // fullscreen re-parents the panel, so re-focus then too or the number-key
  // shortcuts go dead.
  useEffect(() => {
    if (isShown && !textOnly && !otherActive.get(currentStep)) {
      containerRef.current?.focus();
    }
  }, [currentStep, otherActive, isFullscreen, isShown, textOnly]);

  // Grow the field to its content up to the cap, then let it scroll. Runs
  // whenever the field (re)appears, because a saved answer may already span
  // several lines by the time its step comes back into view.
  const fitOtherField = useCallback((target: HTMLTextAreaElement) => {
    target.style.height = 'auto';
    target.style.height = `${Math.min(target.scrollHeight, OTHER_FIELD_MAX_HEIGHT_PX)}px`;
  }, []);

  useEffect(() => {
    if (!isShown || (!textOnly && !otherActive.get(currentStep))) return;
    const field = otherInputRef.current;
    if (!field) return;
    field.focus();
    fitOtherField(field);
  }, [otherActive, currentStep, fitOtherField, isFullscreen, isShown, textOnly]);

  // Notes alongside a picked option (fork). Called after the focus effects
  // above so it can hand focus back to the notes field after them.
  const notes = useAskQuestionNotes({
    questions,
    currentStep,
    otherOn: otherActive.get(currentStep) || false,
    isFullscreen,
    isShown,
    initialNotes: savedDraft.notes,
  });
  const { labelFor: notesLabelFor, buildAnnotations: buildNotesAnnotations, open: openNotes } = notes;
  useSaveAskQuestionDraft(request.requestId, questions, {
    step: currentStep, selections, otherTexts, otherActive, notes: notes.notesByStep,
  });

  if (answerDraft && draftKey !== loadedAnswerDraft) {
    const selected = new Map<number, Set<string>>();
    const freeText = new Map<number, string>();
    const freeTextOpen = new Map<number, boolean>();
    const draftNotes: Record<number, string> = {};
    answerDraft.forEach(({ answer, notes: entryNotes }, index) => {
      if (entryNotes) draftNotes[index] = entryNotes;
      if (!answer) return;
      if (questions[index]?.options.some((option) => option.label === answer)) {
        selected.set(index, new Set([answer]));
      } else {
        freeText.set(index, answer);
        freeTextOpen.set(index, true);
      }
    });
    setSelections(selected);
    setOtherTexts(freeText);
    setOtherActive(freeTextOpen);
    notes.restore(draftNotes);
    setLoadedAnswerDraft(draftKey);
  }

  const toggleOption = useCallback((qIdx: number, label: string, multiSelect: boolean) => {
    setSelections(prev => {
      const next = new Map(prev);
      const current = new Set(next.get(qIdx) || []);
      if (multiSelect) {
        if (current.has(label)) current.delete(label);
        else current.add(label);
      } else {
        current.clear();
        current.add(label);
        setOtherActive(p => { const n = new Map(p); n.set(qIdx, false); return n; });
      }
      next.set(qIdx, current);
      return next;
    });
  }, []);

  const toggleOther = useCallback((qIdx: number, multiSelect: boolean) => {
    setOtherActive(prev => {
      const next = new Map(prev);
      const wasActive = next.get(qIdx) || false;
      next.set(qIdx, !wasActive);
      if (!multiSelect && !wasActive) {
        setSelections(p => { const n = new Map(p); n.set(qIdx, new Set()); return n; });
      }
      return next;
    });
  }, []);

  const setOtherText = useCallback((qIdx: number, text: string) => {
    setOtherTexts(prev => { const next = new Map(prev); next.set(qIdx, text); return next; });
  }, []);

  const buildAnswers = useCallback(() => {
    const answers: Record<string, string> = {};
    questions.forEach((q, idx) => {
      const selected = Array.from(selections.get(idx) || []);
      const isOther = otherActive.get(idx) || false;
      const otherText = (otherTexts.get(idx) || '').trim();
      if (isOther && otherText) selected.push(otherText);
      if (selected.length > 0) answers[q.question] = selected.join(', ');
    });
    return answers;
  }, [questions, selections, otherActive, otherTexts]);

  // Picked labels in option order, then the typed answer, then the notes, for each question.
  const buildLabelLists = useCallback(() => questions.map((q, idx) => {
    const selected = selections.get(idx) || new Set<string>();
    const labels = q.options.map((option) => option.label).filter((label) => selected.has(label));
    const otherText = (otherTexts.get(idx) || '').trim();
    if (q.custom !== false && (otherActive.get(idx) || (isCodex && q.options.length === 0)) && otherText) labels.push(otherText);
    const notesLabel = isCodex ? null : notesLabelFor(idx);
    if (notesLabel) labels.push(notesLabel);
    return labels;
  }), [questions, selections, otherActive, otherTexts, notesLabelFor, isCodex]);

  // Answering ends the panel's job, so drop out of fullscreen to reveal the
  // chat stream (and whatever the agent replies next).
  const handleSubmit = useCallback(() => {
    const labels = answersAsLabelLists ? buildLabelLists() : null;
    if (cannotSubmit) return;
    setIsFullscreen(false);
    // A Codex async send can fail; its draft goes when the answer is accepted.
    if (!isCodexAsync) clearAskQuestionDraft(request.requestId);
    const annotations = buildNotesAnnotations();
    if (labels) {
      onDecision(request.requestId, {
        allow: true,
        updatedInput: { answers: labels, ...(isCodex && Object.keys(annotations).length > 0 ? { annotations } : {}) },
      });
      return;
    }
    onDecision(request.requestId, {
      allow: true,
      updatedInput: {
        ...input,
        answers: buildAnswers(),
        ...(Object.keys(annotations).length > 0 ? { annotations } : {}),
      },
    });
  }, [onDecision, request.requestId, input, buildAnswers, buildNotesAnnotations, buildLabelLists, answersAsLabelLists, cannotSubmit, isCodex, isCodexAsync]);

  // Claude carries on without answers; a dismissed OpenCode question is
  // rejected, which ends that turn as OpenCode's own Dismiss does.
  const handleSkip = useCallback(() => {
    if (cannotSkip) return;
    setIsFullscreen(false);
    clearAskQuestionDraft(request.requestId);
    if (answersAsLabelLists) {
      onDecision(request.requestId, { allow: false });
      return;
    }
    onDecision(request.requestId, { allow: true, updatedInput: { ...input, answers: {} } });
  }, [onDecision, request.requestId, input, answersAsLabelLists, cannotSkip]);

  // Keyboard handler for number keys and navigation
  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    // Don't capture keys when typing in the "Other" field
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

    const q = questions[currentStep];
    if (!q) return;
    const multi = q.multiSelect || false;
    const optCount = q.options.length;

    // Number keys 1-9 for options
    const num = parseInt(e.key);
    if (!isNaN(num) && num >= 1 && num <= optCount) {
      e.preventDefault();
      toggleOption(currentStep, q.options[num - 1].label, multi);
      return;
    }

    // 0 for "Other"
    if (e.key === '0' && q.custom !== false) {
      e.preventDefault();
      toggleOther(currentStep, multi);
      return;
    }

    // n for notes
    if ((e.key === 'n' || e.key === 'N') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      openNotes();
      return;
    }

    // Enter to advance / submit
    if (e.key === 'Enter') {
      e.preventDefault();
      const isLast = currentStep === questions.length - 1;
      if (isLast) handleSubmit();
      else setCurrentStep(s => s + 1);
      return;
    }

    // Escape to skip
    if (e.key === 'Escape') {
      e.preventDefault();
      handleSkip();
      return;
    }
  }, [currentStep, questions, toggleOption, toggleOther, openNotes, handleSubmit, handleSkip]);

  if (questions.length === 0) return null;

  const total = questions.length;
  const isSingle = total === 1;
  const q = questions[currentStep];
  const multi = q.multiSelect || false;
  const selected = selections.get(currentStep) || new Set<string>();
  const isOtherOn = textOnly || otherActive.get(currentStep) || false;
  // While the multi-line field is active, a bare Enter is a line break, so the
  // advance/submit key is the explicit combo — Next and Submit must agree.
  const keyHint = isOtherOn || notes.isOpen ? 'Ctrl+Enter' : 'Enter';
  const isLast = currentStep === total - 1;
  const isFirst = currentStep === 0;
  const hasCurrentSelection = selected.size > 0
    || (isOtherOn && (otherTexts.get(currentStep) || '').trim().length > 0)
    || notes.hasText;

  // Split out of the card so fullscreen can pin it to the bottom of the
  // viewport — the card's own `overflow-hidden` would trap a sticky footer.
  const footer = (
    <div className={`flex items-center justify-between gap-2 border-gray-100 px-4 dark:border-gray-700/50 ${
      isFullscreen
        ? 'py-3'
        : 'border-t bg-gray-50/50 py-2 dark:bg-gray-800/50'
    }`}>
      <button
        type="button"
        onClick={handleSkip}
        disabled={cannotSkip}
        className={`text-gray-400 transition-colors hover:text-gray-600 disabled:cursor-not-allowed disabled:opacity-50 dark:text-gray-500 dark:hover:text-gray-300 ${
          isFullscreen ? 'text-[13px]' : 'text-[11px]'
        }`}
      >
        {answersAsLabelLists && !isCodex
          ? t('chat:agentPrompts.dismiss', { defaultValue: 'Dismiss' })
          : isSingle ? t('chat:misc.skipOne') : t('chat:misc.skipAll')}
        <span className="ml-1 text-[9px] text-gray-300 dark:text-gray-600">Esc</span>
      </button>

      <div className="flex items-center gap-1.5">
        {!isCodexAsync && tokenUsage}
        {!isSingle && !isFirst && (
          <button
            type="button"
            onClick={() => setCurrentStep(s => s - 1)}
            className={`inline-flex items-center gap-0.5 rounded-lg font-medium text-gray-600 transition-all duration-150 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700/60 ${
              isFullscreen ? 'px-3.5 py-2.5 text-[14px]' : 'px-2.5 py-1.5 text-[11px]'
            }`}
          >
            <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
            Back
          </button>
        )}

        {isLast ? (
          <button
            type="button"
            onClick={handleSubmit}
            disabled={cannotSubmit || (answersAsLabelLists
              ? !buildLabelLists().some((labels) => labels.length > 0) && !notes.hasAnyText
              : !hasCurrentSelection && !Object.keys(buildAnswers()).length && !notes.hasAnyText)}
            className={`inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-blue-600 to-blue-500 font-semibold text-white shadow-sm transition-all duration-200 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-30 disabled:shadow-none dark:from-blue-500 dark:to-blue-600 ${
              isFullscreen ? 'px-6 py-2.5 text-[14px]' : 'px-3.5 py-1.5 text-[11px]'
            }`}
          >
            {sending ? t('chat:agentPrompts.sendingAnswers', { defaultValue: 'Sending answers…' }) : 'Submit'}
            <span className="ml-0.5 font-mono text-[9px] opacity-70">{keyHint}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setCurrentStep(s => s + 1)}
            className={`inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-blue-600 to-blue-500 font-semibold text-white shadow-sm transition-all duration-200 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-30 dark:from-blue-500 dark:to-blue-600 ${
              isFullscreen ? 'px-6 py-2.5 text-[14px]' : 'px-3.5 py-1.5 text-[11px]'
            }`}
          >
            Next
            <span className="ml-0.5 font-mono text-[9px] opacity-70">{keyHint}</span>
          </button>
        )}
      </div>
    </div>
  );

  const panel = (
    <div
      ref={containerRef}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className={`w-full outline-none transition-all duration-500 ease-out ${
        mounted ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0'
      }`}
    >
      <div className="relative overflow-hidden rounded-2xl border border-gray-200/80 bg-white shadow-lg dark:border-gray-700/50 dark:bg-gray-800/90 dark:shadow-2xl">
        {/* Accent line */}
        <div className="absolute left-0 right-0 top-0 h-[2px] bg-gradient-to-r from-blue-500 via-cyan-400 to-teal-400" />

        {/* Header — compact */}
        <div className="px-4 pt-3.5">
          {isCodexAsync && answerContext?.answerError && <p role="alert" className="mb-2 text-xs text-destructive">{answerContext.answerError}</p>}
          <div className="mb-1.5 flex items-center gap-2.5">
            {/* Question icon */}
            <div className="relative flex-shrink-0">
              <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500/10 to-cyan-500/10 dark:from-blue-400/15 dark:to-cyan-400/15">
                <svg className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827m0 3h.01" />
                </svg>
              </div>
              <div className="absolute -right-0.5 -top-0.5 h-2 w-2 animate-pulse rounded-full bg-cyan-400 dark:bg-cyan-500" />
            </div>

            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="text-[10px] font-medium uppercase tracking-wide text-gray-400 dark:text-gray-500">
                {t('chat:agentPrompts.needsInput', {
                  agent: agentLabel || 'Claude',
                  defaultValue: '{{agent}} needs your input',
                })}
              </span>
              {q.header && (
                <span className="inline-flex items-center rounded border border-blue-100 bg-blue-50 px-1.5 py-px text-[9px] font-semibold uppercase tracking-wider text-blue-600 dark:border-blue-800/50 dark:bg-blue-900/30 dark:text-blue-400">
                  {q.header}
                </span>
              )}
            </div>

            {/* Step counter */}
            {!isSingle && (
              <span className="flex-shrink-0 text-[10px] tabular-nums text-gray-400 dark:text-gray-500">
                {currentStep + 1}/{total}
              </span>
            )}

            {/* Fullscreen — the surface has its own close button, so the
                toggle only needs to offer the way in */}
            {!isFullscreen && (
              <FullscreenToggleButton
                label="Fullscreen"
                onClick={() => setIsFullscreen(true)}
                className="-mr-1 flex-shrink-0 text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300"
              />
            )}
          </div>

          {/* Progress dots (multi-question) */}
          {!isSingle && (
            <div className="mb-2 flex items-center gap-1">
              {questions.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setCurrentStep(i)}
                  className={`h-[3px] rounded-full transition-all duration-300 ${
                    i === currentStep
                      ? 'w-5 bg-blue-500 dark:bg-blue-400'
                      : i < currentStep
                        ? 'w-2.5 bg-blue-300 dark:bg-blue-600'
                        : 'w-2.5 bg-gray-200 dark:bg-gray-700'
                  }`}
                />
              ))}
            </div>
          )}
        </div>

        {/* Question and options scroll together under a height cap, so a long
            question cannot push the footer (and Submit) off screen (fork). */}
        <div className={`scrollbar-thin ${isFullscreen ? '' : 'max-h-[50vh] overflow-y-auto'}`}>
        <div className="px-4 pb-2">
          <AskQuestionText
            text={q.question}
            canOpenFiles
            className={`font-medium leading-snug text-gray-900 dark:text-gray-100 ${isFullscreen ? 'text-[19px]' : fontClasses.question}`}
          />
          {multi && (
            <span className="text-[10px] text-gray-400 dark:text-gray-500">Select all that apply</span>
          )}
        </div>

        {/* Options — tight spacing */}
        <div className="px-4 pb-2" role={multi ? 'group' : 'radiogroup'} aria-label={q.question}>
          <div className="space-y-1">
            {q.options.map((opt, optIdx) => {
              const isSelected = selected.has(opt.label);
              return (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => toggleOption(currentStep, opt.label, multi)}
                  className={`group flex w-full items-center gap-2.5 rounded-lg border text-left transition-all duration-150 ${
                    isFullscreen ? 'px-3.5 py-3' : 'px-3 py-2'
                  } ${
                    isSelected
                      ? 'border-blue-300 bg-blue-50/80 ring-1 ring-blue-200/50 dark:border-blue-600 dark:bg-blue-900/25 dark:ring-blue-700/30'
                      : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50/60 dark:border-gray-700/60 dark:hover:border-gray-600 dark:hover:bg-gray-700/40'
                  }`}
                >
                  {/* Keyboard hint */}
                  <kbd className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded font-mono text-[10px] transition-all duration-150 ${
                    isSelected
                      ? 'bg-blue-500 font-semibold text-white dark:bg-blue-500'
                      : 'border border-gray-200 bg-gray-100 text-gray-400 group-hover:border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-500 dark:group-hover:border-gray-600'
                  }`}>
                    {optIdx + 1}
                  </kbd>

                  <div className="min-w-0 flex-1">
                    <div className={`leading-tight transition-colors duration-150 ${
                      isFullscreen ? 'text-[18px]' : fontClasses.optionLabel
                    } ${
                      isSelected
                        ? 'font-medium text-gray-900 dark:text-gray-100'
                        : 'text-gray-700 dark:text-gray-300'
                    }`}>
                      {opt.label}
                    </div>
                    {opt.description && (
                      <AskQuestionText
                        text={opt.description}
                        className={`leading-snug transition-colors duration-150 ${
                          isFullscreen ? 'mt-1 text-[15px]' : fontClasses.optionDescription
                        } ${
                          isSelected
                            ? 'text-blue-600/70 dark:text-blue-300/70'
                            : 'text-gray-400 dark:text-gray-500'
                        }`}
                      />
                    )}
                  </div>

                  {/* Selection check */}
                  {isSelected && (
                    <svg className="h-4 w-4 flex-shrink-0 text-blue-500 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                    </svg>
                  )}
                </button>
              );
            })}

            {/* "Other" option, unless the question offers its options only */}
            {q.custom !== false && !textOnly && (
              <button
                type="button"
                onClick={() => toggleOther(currentStep, multi)}
                className={`group flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-all duration-150 ${
                  isOtherOn
                    ? 'border-blue-300 bg-blue-50/80 ring-1 ring-blue-200/50 dark:border-blue-600 dark:bg-blue-900/25 dark:ring-blue-700/30'
                    : 'border-dashed border-gray-200 hover:border-gray-300 hover:bg-gray-50/60 dark:border-gray-700/60 dark:hover:border-gray-600 dark:hover:bg-gray-700/40'
                }`}
              >
                <kbd className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded font-mono text-[10px] transition-all duration-150 ${
                  isOtherOn
                    ? 'bg-blue-500 font-semibold text-white dark:bg-blue-500'
                    : 'border border-gray-200 bg-gray-100 text-gray-400 group-hover:border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-500 dark:group-hover:border-gray-600'
                }`}>
                  0
                </kbd>
                <span className={`leading-tight transition-colors ${
                  isFullscreen ? 'text-[18px]' : 'text-[13px]'
                } ${
                  isOtherOn
                    ? 'font-medium text-gray-900 dark:text-gray-100'
                    : 'text-gray-500 dark:text-gray-400'
                }`}>
                  Other...
                </span>
                {isOtherOn && (
                  <svg className="ml-auto h-4 w-4 flex-shrink-0 text-blue-500 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                  </svg>
                )}
              </button>
            )}

            {/* Other text field — inline, multi-line. Grows with the answer
                (fitOtherField) and scrolls past the cap. No hint chip over
                the text: it used to cover the tail of a long single-line
                entry, and with a multi-line field Enter is no longer the
                submit key anyway. */}
            {q.custom !== false && isOtherOn && (q.secret ? (
              <AskQuestionSecretField
                indent={!textOnly}
                value={otherTexts.get(currentStep) || ''}
                placeholder={t('chat:misc.typeAnswer')}
                className={fontClasses.optionLabel}
                onChange={(value) => setOtherText(currentStep, value)}
                onAdvance={() => {
                  if (isLast) handleSubmit();
                  else setCurrentStep(s => s + 1);
                }}
              />
            ) : (
              <div className={textOnly ? undefined : 'pl-[30px] pr-0.5'}>
                <textarea
                  ref={otherInputRef}
                  rows={1}
                  value={otherTexts.get(currentStep) || ''}
                  onChange={(e) => {
                    setOtherText(currentStep, e.target.value);
                    fitOtherField(e.target);
                    notes.markOtherTyped();
                  }}
                  onKeyDown={(e) => {
                    // Enter alone is a line break in a multi-line field; only
                    // the explicit combo advances or submits, so a line break
                    // mid-answer can never ship a half-finished panel.
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      if (isLast) handleSubmit();
                      else setCurrentStep(s => s + 1);
                    }
                    // Prevent container keydown from firing
                    e.stopPropagation();
                  }}
                  placeholder={t('chat:misc.typeAnswer')}
                  aria-label={t('chat:misc.typeAnswer')}
                  className={`block w-full resize-none overflow-y-auto rounded-lg border-0 bg-gray-50 px-3 py-1.5 ${fontClasses.optionLabel} text-gray-900 outline-none ring-1 ring-gray-200 transition-shadow duration-200 placeholder:text-gray-400 focus:ring-2 focus:ring-blue-400 dark:bg-gray-900/60 dark:text-gray-100 dark:ring-gray-700 dark:placeholder:text-gray-600 dark:focus:ring-blue-500`}
                />
              </div>
            ))}

            {/* Notes — kept alongside the picked option, offered on every question */}
            <AskQuestionNotesField
              open={notes.isOpen}
              value={notes.text}
              isFullscreen={isFullscreen}
              fieldClassName={fontClasses.optionLabel}
              fieldRef={notes.fieldRef}
              onOpen={notes.open}
              onChange={notes.setText}
              onAdvance={() => {
                if (isLast) handleSubmit();
                else setCurrentStep(s => s + 1);
              }}
            />
          </div>
        </div>
        </div>

        {!isFullscreen && <QuestionOfflineNotice />}
        {!isFullscreen && footer}
      </div>
    </div>
  );

  if (!isFullscreen) return panel;

  return (
    <FullscreenSurface
      open
      onClose={() => setIsFullscreen(false)}
      title={sessionTitle || t('chat:agentPrompts.needsInput', {
        agent: agentLabel || 'Claude',
        defaultValue: '{{agent}} needs your input',
      })}
      closeLabel="Exit fullscreen"
      footer={<><QuestionOfflineNotice />{footer}</>}
    >
      {panel}
    </FullscreenSurface>
  );
};
