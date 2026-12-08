import { useTranslation } from 'react-i18next';

import { useChatWidthClasses } from '@/shared/hooks/useChatTypography';
import type { PendingSteer } from '@/shared/types';

type SteeredMessageCardProps = {
  steer: PendingSteer;
  /** The provider's display name, e.g. "Claude". */
  providerLabel: string;
  onRestore?: (steer: PendingSteer) => void;
};

/**
 * Rendered by chat's ChatComposer for a message sent into the running turn
 * that the agent has not read yet. There is no edit or delete: the message is
 * already in the agent's input. The card goes away when the agent reads it and
 * it appears in the transcript, where it was read.
 */
export default function SteeredMessageCard({ steer, providerLabel, onRestore }: SteeredMessageCardProps) {
  const { t } = useTranslation('chat');
  const attachmentCount = steer.uploadedAttachments.length || steer.attachments.length;
  // The reading-width setting (fork entry 3), like the queued card beside it.
  const widthClasses = useChatWidthClasses();

  return (
    <div className={`settings-content-enter mx-auto mb-2 ${widthClasses.column} rounded-xl rounded-t-none border border-primary/30 bg-primary/[0.06] px-3 py-2`}>
      <div className="flex items-start gap-2.5">
        <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary ${steer.status === 'uncertain' ? '' : 'animate-pulse'}`} aria-hidden />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-primary/80">
            <span>{t('input.steer.label', { defaultValue: 'Steering' })}</span>
            <span className="normal-case text-muted-foreground/70" role="status">
              · {steer.status === 'sending'
                ? t('input.steer.sending', { defaultValue: 'Sending…' })
                : steer.status === 'uncertain'
                ? t('input.steer.uncertain', { defaultValue: 'Delivery unconfirmed. Check the conversation before sending again.' })
                : t('input.steer.willRead', { provider: providerLabel, defaultValue: '{{provider}} reads it at its next tool call' })}
            </span>
          </div>
          <p className="mt-0.5 max-h-28 overflow-y-auto whitespace-pre-wrap break-words text-sm text-foreground/90">
            {steer.content}
          </p>
          {attachmentCount > 0 && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t('input.steer.attachments', { count: attachmentCount, defaultValue: '{{count}} files attached' })}
            </p>
          )}
        </div>
        {steer.status === 'uncertain' && onRestore && (
          <button type="button" className="shrink-0 text-xs text-primary hover:underline" onClick={() => onRestore(steer)}>
            {t('input.steer.restore', { defaultValue: 'Restore draft' })}
          </button>
        )}
      </div>
    </div>
  );
}
