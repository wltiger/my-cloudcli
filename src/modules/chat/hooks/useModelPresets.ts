import { useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { DEFAULT_EFFORT_VALUE } from '@/shared/constants';
import type { LLMProvider, ProviderAuthStatusMap, ProviderModelsDefinition } from '@/shared/types';
import { readUserPreference, subscribeToUserPreferences } from '@/shared/userSettings';
import type { ModelPresetRow } from '@/modules/chat/transcript/ModelPresets';
import { prettifyModelLabel } from '@/modules/chat/utils/modelLabel';
import {
  findPresetProblem,
  isSamePreset,
  parseModelPresets,
  updateModelPresets,
  type ModelPreset,
} from '@/modules/chat/utils/modelPresets';
import { moveItem } from '@/modules/chat/utils/moveItem';

const readStored = (): unknown => readUserPreference<unknown>('modelPresets', null);

type UseModelPresetsArgs = {
  /** The combination the new chat would start with now. */
  current: ModelPreset;
  catalogs: Partial<Record<LLMProvider, ProviderModelsDefinition>>;
  authStatus: Partial<ProviderAuthStatusMap>;
};

type UseModelPresetsResult = {
  rows: ModelPresetRow[];
  /** The current effort as the card shows it; empty when the model has no levels. */
  currentEffortLabel: string;
  isCurrentSaved: boolean;
  /** Saves the current combination at the end of the list, or removes it when it is already saved. */
  toggleCurrent: () => void;
  remove: (preset: ModelPreset) => void;
  move: (from: number, to: number) => void;
};

/** The user's model presets, the same on every device, ready to be drawn. Used by ProviderSelectionEmptyState. */
export function useModelPresets({ current, catalogs, authStatus }: UseModelPresetsArgs): UseModelPresetsResult {
  const { t } = useTranslation('chat');
  const stored = useSyncExternalStore(subscribeToUserPreferences, readStored);
  const presets = useMemo(() => parseModelPresets(stored), [stored]);

  const findOption = ({ provider, model }: ModelPreset) => (
    catalogs[provider]?.OPTIONS.find((option) => option.value === model)
  );
  const describeEffort = (preset: ModelPreset) => {
    if (preset.effort !== DEFAULT_EFFORT_VALUE) {
      return preset.effort;
    }
    return findOption(preset)?.effort?.values.length ? t('composer.effortDefault', { defaultValue: 'Default' }) : '';
  };

  const isCurrentSaved = presets.some((preset) => isSamePreset(preset, current));
  const remove = (preset: ModelPreset) => {
    void updateModelPresets((latest) => latest.filter((entry) => !isSamePreset(entry, preset)));
  };

  return {
    rows: presets.map((preset) => {
      const auth = authStatus[preset.provider];
      return {
        preset,
        key: `${preset.provider}:${preset.model}:${preset.effort}`,
        modelLabel: findOption(preset)?.label || preset.label || prettifyModelLabel(preset.model) || preset.model,
        effortLabel: describeEffort(preset),
        isCurrent: isSamePreset(preset, current),
        problem: findPresetProblem(
          preset,
          catalogs[preset.provider],
          auth !== undefined && !auth.loading && !auth.authenticated,
        ),
      };
    }),
    currentEffortLabel: describeEffort(current),
    isCurrentSaved,
    toggleCurrent: () => {
      if (isCurrentSaved) {
        remove(current);
        return;
      }
      void updateModelPresets((latest) => (
        latest.some((preset) => isSamePreset(preset, current)) ? latest : [...latest, current]
      ));
    },
    remove,
    move: (from, to) => {
      void updateModelPresets((latest) => {
        // The latest list can hold more than the one on screen: move by the same distance there.
        const position = latest.findIndex((preset) => isSamePreset(preset, presets[from]));
        if (position < 0) {
          return latest;
        }
        const target = to === 0 ? 0 : Math.min(latest.length - 1, Math.max(0, position + to - from));
        return moveItem(latest, position, target);
      });
    },
  };
}
