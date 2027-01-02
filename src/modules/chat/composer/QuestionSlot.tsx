import { useContext, useEffect, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { QuestionPanelStateContext } from '@/modules/chat/tools/InteractiveRenderers/questionPanelStateContext';
import { QuestionPanelUsageContext } from '@/modules/chat/tools/InteractiveRenderers/questionPanelUsageContext';

type QuestionSlotProps = {
  isShown: boolean;
  isOffline: boolean;
  /** How many more groups of questions wait behind this one. */
  waitingCount: number;
  onShowNext: () => void;
  children: ReactNode;
};

/**
 * One group of questions in the permission banner, and below it the way to the
 * next group (fork). A group that is not on screen is hidden rather than
 * removed: that keeps half a form, and a password, which is saved nowhere.
 */
export function QuestionSlot({ isShown, isOffline, waitingCount, onShowNext, children }: QuestionSlotProps) {
  const { t } = useTranslation('chat');
  const tokenUsage = useContext(QuestionPanelUsageContext);
  const panelState = useMemo(() => ({ isShown, isOffline }), [isShown, isOffline]);
  const slotRef = useRef<HTMLDivElement>(null);
  // Whether the slot was hidden before: only coming back to the screen moves
  // the keyboard here, a first group that simply opens does not.
  const wasHiddenRef = useRef(false);

  useEffect(() => {
    if (!isShown) {
      wasHiddenRef.current = true;
      return;
    }
    if (wasHiddenRef.current) {
      wasHiddenRef.current = false;
      // Runs after the panel's own effects, which may have picked a field.
      if (!slotRef.current?.contains(document.activeElement)) {
        slotRef.current?.focus();
      }
    }
  }, [isShown]);

  return (
    <div ref={slotRef} hidden={!isShown} tabIndex={-1} className="outline-none">
      <QuestionPanelStateContext.Provider value={panelState}>
        <QuestionPanelUsageContext.Provider value={isShown ? tokenUsage : null}>
          {children}
        </QuestionPanelUsageContext.Provider>
      </QuestionPanelStateContext.Provider>
      {waitingCount > 0 && (
        <button
          type="button"
          onClick={onShowNext}
          className="mt-1 w-full rounded-md px-2 py-1.5 text-center text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          {t('agentPrompts.moreQuestions', { count: waitingCount })}
        </button>
      )}
    </div>
  );
}
