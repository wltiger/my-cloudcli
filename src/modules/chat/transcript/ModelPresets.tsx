import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Trash2 } from 'lucide-react';

import { Button, CommandGroup, CommandItem, LLMProviderLogo } from '@/shared/ui';
import { cn } from '@/shared/utils';
import ReorderButtons from '@/modules/chat/modals/ReorderButtons';
import type { ModelPreset, ModelPresetProblem } from '@/modules/chat/utils/modelPresets';

/** A preset ready to be drawn: its texts, whether it is the combination in use, and what keeps it from being used. */
export type ModelPresetRow = {
  preset: ModelPreset;
  key: string;
  modelLabel: string;
  /** Empty when the model has no levels. */
  effortLabel: string;
  isCurrent: boolean;
  problem: ModelPresetProblem | null;
};

type ModelPresetListProps = {
  rows: ModelPresetRow[];
  onSelect: (preset: ModelPreset) => void;
};

function PresetLabel({ row }: { row: ModelPresetRow }) {
  return (
    <>
      <LLMProviderLogo provider={row.preset.provider} className="h-4 w-4 shrink-0" />
      <span className="truncate">{row.modelLabel}</span>
      {row.effortLabel && <span className="shrink-0 text-muted-foreground">· {row.effortLabel}</span>}
    </>
  );
}

const rowName = (row: ModelPresetRow) => (row.effortLabel ? `${row.modelLabel} · ${row.effortLabel}` : row.modelLabel);

type ModelPresetsProps = ModelPresetListProps & {
  onMove: (from: number, to: number) => void;
  onRemove: (preset: ModelPreset) => void;
};

/** The presets on the new-session page: one tap picks all three, "Manage" arranges them. Rendered by ProviderSelectionEmptyState. */
export default function ModelPresets({ rows, onSelect, onMove, onRemove }: ModelPresetsProps) {
  const { t } = useTranslation('chat');
  // Arranging is a mode of its own, so the order and remove buttons are not in the way of a pick.
  const [managing, setManaging] = useState(false);

  if (rows.length === 0) {
    return null;
  }

  return (
    <section className="mx-auto mt-3 max-w-xs" aria-label={t('modelPresets.title')}>
      <div className="flex items-center justify-between px-1">
        <h3 className="text-[11px] font-medium text-muted-foreground">{t('modelPresets.title')}</h3>
        <button
          type="button"
          onClick={() => setManaging((current) => !current)}
          className="rounded px-1 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
        >
          {managing ? t('modelPresets.done') : t('modelPresets.manage')}
        </button>
      </div>
      <ul className="scrollbar-thin mt-1 max-h-56 space-y-1 overflow-y-auto">
        {rows.map((row, index) => {
          const problem = row.problem ? t(`modelPresets.problem.${row.problem}`) : undefined;
          return (
            <li key={row.key} className="flex items-center rounded-lg border border-border/60 bg-background text-xs">
              {managing ? (
                <>
                  <div className={cn('flex min-w-0 flex-1 items-center gap-1.5 px-2.5 py-1', row.problem && 'opacity-50')} title={problem}>
                    <PresetLabel row={row} />
                  </div>
                  <ReorderButtons
                    name={rowName(row)}
                    index={index}
                    count={rows.length}
                    onMove={(toIndex) => onMove(index, toIndex)}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => onRemove(row.preset)}
                    className="h-8 w-8 rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    aria-label={t('modelPresets.remove', { name: rowName(row) })}
                    title={t('modelPresets.remove', { name: rowName(row) })}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={row.problem !== null}
                  title={problem}
                  aria-current={row.isCurrent || undefined}
                  onClick={() => onSelect(row.preset)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2.5 py-2 text-left text-foreground transition-colors hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                >
                  <PresetLabel row={row} />
                  {problem && <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">{problem}</span>}
                  {row.isCurrent && !problem && <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-primary" />}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The presets as the first group of the model picker's list. Rendered by ProviderSelectionEmptyState. */
export function ModelPresetGroup({ rows, onSelect }: ModelPresetListProps) {
  const { t } = useTranslation('chat');

  if (rows.length === 0) {
    return null;
  }

  return (
    <CommandGroup heading={t('modelPresets.title')} className="border-b border-border/40">
      {rows.map((row) => (
        <CommandItem
          key={row.key}
          // The key keeps two presets apart for cmdk, which knows items by value.
          value={`${t('modelPresets.title')} ${rowName(row)} ${row.key}`}
          disabled={row.problem !== null}
          onSelect={() => onSelect(row.preset)}
        >
          <PresetLabel row={row} />
          {row.isCurrent && <Check className="ml-auto h-4 w-4 shrink-0 text-primary" />}
        </CommandItem>
      ))}
    </CommandGroup>
  );
}
