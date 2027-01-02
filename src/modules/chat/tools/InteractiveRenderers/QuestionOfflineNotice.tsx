import { useContext } from 'react';
import { useTranslation } from 'react-i18next';

import { QuestionPanelStateContext } from '@/modules/chat/tools/InteractiveRenderers/questionPanelStateContext';

/** Says why an answer cannot be sent right now (fork). Shown above the buttons of chat's question panels. */
export function QuestionOfflineNotice() {
  const { t } = useTranslation();
  const { isOffline } = useContext(QuestionPanelStateContext);
  if (!isOffline) {
    return null;
  }
  return (
    <p role="status" className="px-4 py-1.5 text-xs text-amber-700 dark:text-amber-300">
      {t('chat:agentPrompts.offline', { defaultValue: 'Reconnecting… You can answer once the connection is back.' })}
    </p>
  );
}
