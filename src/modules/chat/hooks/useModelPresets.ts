import { useMemo, useSyncExternalStore } from 'react';

import { readUserPreference, subscribeToUserPreferences } from '@/shared/userSettings';
import { isSamePreset, parseModelPresets, saveModelPresets, type ModelPreset } from '@/modules/chat/utils/modelPresets';
import { moveItem } from '@/modules/chat/utils/moveItem';

const readStored = (): unknown => readUserPreference<unknown>('modelPresets', null);

type UseModelPresetsResult = {
  presets: ModelPreset[];
  isSaved: (preset: ModelPreset) => boolean;
  /** Saves a combination at the end of the list, or removes it when it is already saved. */
  toggle: (preset: ModelPreset) => void;
  remove: (preset: ModelPreset) => void;
  move: (from: number, to: number) => void;
};

/** The user's model presets, the same on every device. Used by ProviderSelectionEmptyState. */
export function useModelPresets(): UseModelPresetsResult {
  const stored = useSyncExternalStore(subscribeToUserPreferences, readStored);
  const presets = useMemo(() => parseModelPresets(stored), [stored]);

  const isSaved = (preset: ModelPreset) => presets.some((entry) => isSamePreset(entry, preset));
  const remove = (preset: ModelPreset) => saveModelPresets(presets.filter((entry) => !isSamePreset(entry, preset)));

  return {
    presets,
    isSaved,
    toggle: (preset) => (isSaved(preset) ? remove(preset) : saveModelPresets([...presets, preset])),
    remove,
    move: (from, to) => saveModelPresets(moveItem(presets, from, to)),
  };
}
