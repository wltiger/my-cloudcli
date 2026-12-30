import { DEFAULT_EFFORT_VALUE } from '@/shared/constants';
import { readUserPreference, writeUserPreference } from '@/shared/userSettings';
import type { LLMProvider, ProviderModelsDefinition } from '@/shared/types';

/** An agent, a model and a reasoning effort the user picks together for a new session. */
export type ModelPreset = {
  provider: LLMProvider;
  /** The catalog's model id, a custom model's `#variant` included. */
  model: string;
  /** `default` leaves the level to the model. */
  effort: string;
  /** The model's name when it was saved, shown until the catalog has loaded. */
  label?: string;
};

/** Why a preset cannot be used right now; it stays listed, so it works again once that is fixed. */
export type ModelPresetProblem = 'signedOut' | 'modelMissing' | 'modelOff' | 'effortMissing';

const isModelPreset = (value: unknown): value is ModelPreset => {
  const preset = value as Partial<ModelPreset> | null;
  return typeof preset?.provider === 'string'
    && typeof preset.model === 'string'
    && typeof preset.effort === 'string';
};

/** The saved presets in the user's order, from the raw preference value. */
export const parseModelPresets = (stored: unknown): ModelPreset[] => (
  Array.isArray(stored) ? stored.filter(isModelPreset) : []
);

export const saveModelPresets = (presets: ModelPreset[]): void => writeUserPreference('modelPresets', presets);

export const isSamePreset = (left: ModelPreset, right: ModelPreset): boolean => (
  left.provider === right.provider && left.model === right.model && left.effort === right.effort
);

/** Keeps presets on a custom model whose id was edited in the model library. */
export function renameModelInPresets(provider: LLMProvider, previousId: string, nextId: string): void {
  const presets = parseModelPresets(readUserPreference<unknown>('modelPresets', []));
  if (previousId !== nextId && presets.some((preset) => preset.provider === provider && preset.model === previousId)) {
    saveModelPresets(presets.map((preset) => (
      preset.provider === provider && preset.model === previousId ? { ...preset, model: nextId } : preset
    )));
  }
}

/** `null` when the preset can be used, also while its provider's catalog has not loaded yet. */
export function findPresetProblem(
  preset: ModelPreset,
  catalog: ProviderModelsDefinition | undefined,
  isSignedOut: boolean,
): ModelPresetProblem | null {
  if (isSignedOut) {
    return 'signedOut';
  }
  if (!catalog) {
    return null;
  }
  const option = catalog.OPTIONS.find((entry) => entry.value === preset.model);
  if (!option) {
    return 'modelMissing';
  }
  if (option.isDisabled) {
    return 'modelOff';
  }
  return preset.effort === DEFAULT_EFFORT_VALUE
    || option.effort?.values.some((level) => level.value === preset.effort)
    ? null
    : 'effortMissing';
}
