import { useTranslation } from 'react-i18next';

import type { ProviderModelOption } from '@/shared/types';
import ReorderButtons from '@/modules/chat/modals/ReorderButtons';

type CustomModelArrangeControlsProps = {
  option: ProviderModelOption;
  index: number;
  count: number;
  /** A change is being saved. */
  busy: boolean;
  onMove: (toIndex: number) => void;
  onSetDisabled: (disabled: boolean) => void;
};

/** One custom model's place in the pickers and whether it shows there. Rendered by ModelLibraryPanel under each row. */
export default function CustomModelArrangeControls({
  option,
  index,
  count,
  busy,
  onMove,
  onSetDisabled,
}: CustomModelArrangeControlsProps) {
  const { t } = useTranslation('chat');

  return (
    <div className="mt-2 flex items-center justify-between gap-2 border-t border-border/50 pt-2">
      <label className="flex cursor-pointer items-center gap-2 text-[11px] text-muted-foreground">
        <input
          type="checkbox"
          checked={!option.isDisabled}
          disabled={busy}
          onChange={(event) => onSetDisabled(!event.target.checked)}
          className="h-4 w-4 shrink-0 rounded border-border accent-primary"
          aria-label={t('modelLibrary.showInPickersFor', { name: option.label })}
        />
        {t('modelLibrary.showInPickers')}
      </label>
      <ReorderButtons name={option.label} index={index} count={count} disabled={busy} onMove={onMove} />
    </div>
  );
}
