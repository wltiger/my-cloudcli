import { DEFAULT_EFFORT_VALUE } from '@/shared/constants';
import { api, readApiJson } from '@/shared/api';
import { adoptSavedPreference, readUserPreference, writeUserPreference } from '@/shared/userSettings';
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

/** The saved presets in the user's order, from the raw preference value. Used here and by `useModelPresets`. */
export const parseModelPresets = (stored: unknown): ModelPreset[] => (
  Array.isArray(stored) ? stored.filter(isModelPreset) : []
);

export const isSamePreset = (left: ModelPreset, right: ModelPreset): boolean => (
  left.provider === right.provider && left.model === right.model && left.effort === right.effort
);

/** One change at a time, so the second of two quick taps builds on the first. */
let lastUpdate: Promise<void> = Promise.resolve();

/**
 * Applies one change to the presets the server holds now. The list is stored as
 * a whole, and this page's copy can be hours old: writing that copy back would
 * undo what another device saved in the meantime. A `change` that returns the
 * list it was given saves nothing. Used by `useModelPresets` and,
 * after a model id was edited, by `useChatProviderState`.
 */
export function updateModelPresets(change: (current: ModelPreset[]) => ModelPreset[]): Promise<void> {
  lastUpdate = lastUpdate.then(async () => {
    let current = parseModelPresets(readUserPreference<unknown>('modelPresets', []));
    try {
      const body = await readApiJson<{ preferences?: { modelPresets?: unknown } }>(await api.user.preferences());
      current = parseModelPresets(body.preferences?.modelPresets);
      const next = change(current);
      if (next !== current) {
        await readApiJson(await api.user.savePreferences({ modelPresets: next }));
      }
      adoptSavedPreference('modelPresets', next);
    } catch {
      // Without the server the change is kept like any other preference: on this
      // device, and sent with the next write that gets through.
      writeUserPreference('modelPresets', change(current));
    }
  });
  return lastUpdate;
}

/** Keeps presets on a custom model whose id was edited in the model library. Used by `useChatProviderState`. */
export function renameModelInPresets(provider: LLMProvider, previousId: string, nextId: string): void {
  if (previousId === nextId) {
    return;
  }
  const usesModel = (preset: ModelPreset) => preset.provider === provider && preset.model === previousId;
  void updateModelPresets((presets) => (presets.some(usesModel)
    ? presets
      .map((preset) => (usesModel(preset) ? { ...preset, model: nextId } : preset))
      // A preset may have been waiting under the new id already.
      .filter((preset, index, all) => all.findIndex((entry) => isSamePreset(entry, preset)) === index)
    : presets));
}

/** `null` when the preset can be used, also while its provider's catalog has not loaded yet. Used by `useModelPresets`. */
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
