import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, ArrowUpToLine } from 'lucide-react';

import { Button } from '@/shared/ui';

type ReorderButtonsProps = {
  /** What is moved, for screen readers. */
  name: string;
  index: number;
  count: number;
  disabled?: boolean;
  onMove: (toIndex: number) => void;
};

/**
 * To the top, up and down: buttons rather than dragging, so a list can be
 * arranged on a phone without fighting the scrolling. Used by ModelLibraryPanel
 * for custom models and by ModelPresets for presets.
 */
export default function ReorderButtons({ name, index, count, disabled, onMove }: ReorderButtonsProps) {
  const { t } = useTranslation('chat');
  const moves = [
    { label: t('reorder.top', { name }), Icon: ArrowUpToLine, to: 0, blocked: index === 0 },
    { label: t('reorder.up', { name }), Icon: ArrowUp, to: index - 1, blocked: index === 0 },
    { label: t('reorder.down', { name }), Icon: ArrowDown, to: index + 1, blocked: index === count - 1 },
  ];

  return (
    <div className="flex items-center gap-0.5">
      {moves.map(({ label, Icon, to, blocked }) => (
        <Button
          key={label}
          type="button"
          variant="ghost"
          size="icon"
          disabled={disabled || blocked}
          onClick={() => onMove(to)}
          className="h-8 w-8 rounded-lg text-muted-foreground"
          aria-label={label}
          title={label}
        >
          <Icon className="h-3.5 w-3.5" />
        </Button>
      ))}
    </div>
  );
}
