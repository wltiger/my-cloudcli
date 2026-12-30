import { appConfigDb, providerModelsDb } from '@/modules/database/index.js';
import type { LLMProvider, ProviderModelOption } from '@/shared/types.js';
import { AppError } from '@/shared/utils.js';

/**
 * `app_config` key holding one provider's switched-off custom models, as a JSON
 * array of record ids. App-wide like the rows it names. A deleted model's id
 * can stay behind: record ids are never reused.
 */
const disabledModelsConfigKey = (provider: LLMProvider): string => (
  `provider_models_disabled:${provider}`
);

const readDisabledRecordIds = (
  settings: Pick<typeof appConfigDb, 'get'>,
  provider: LLMProvider,
): number[] => {
  try {
    const stored: unknown = JSON.parse(settings.get(disabledModelsConfigKey(provider)) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id) => typeof id === 'number') : [];
  } catch {
    return [];
  }
};

/**
 * Marks the custom models the user switched off. They stay in the catalog, so a
 * session that runs on one keeps its endpoint, prompt and effort levels; only
 * the pickers leave them out. Used by `provider-models.service.ts`.
 */
export const markDisabledModels = (
  settings: Pick<typeof appConfigDb, 'get'>,
  provider: LLMProvider,
  options: ProviderModelOption[],
): ProviderModelOption[] => {
  const disabledIds = new Set(readDisabledRecordIds(settings, provider));
  return options.map((option) => (
    option.recordId !== undefined && disabledIds.has(option.recordId) ? { ...option, isDisabled: true } : option
  ));
};

const assertRecordExists = (provider: LLMProvider, recordId: number): void => {
  if (!providerModelsDb.getCustomProviderModel(provider, recordId)) {
    throw new AppError('Model not found.', { code: 'MODEL_NOT_FOUND', statusCode: 404 });
  }
};

/** Switches one custom model on or off in every picker. Used by the custom model library routes. */
export const setCustomModelDisabled = (
  provider: LLMProvider,
  recordId: number,
  disabled: boolean,
): void => {
  assertRecordExists(provider, recordId);
  const others = readDisabledRecordIds(appConfigDb, provider).filter((id) => id !== recordId);
  appConfigDb.set(
    disabledModelsConfigKey(provider),
    JSON.stringify(disabled ? [...others, recordId] : others),
  );
};

/**
 * Puts the custom models in the given order. A model the list leaves out (the
 * client cannot see one the provider's restrictions hide) goes after it, in its
 * present order. Used by the custom model library routes.
 */
export const setCustomModelOrder = (provider: LLMProvider, recordIds: number[]): void => {
  recordIds.forEach((recordId) => assertRecordExists(provider, recordId));
  const leftOut = providerModelsDb.listCustomProviderModels(provider)
    .map((record) => record.recordId)
    .filter((recordId) => !recordIds.includes(recordId));
  providerModelsDb.setCustomProviderModelOrder(provider, [...recordIds, ...leftOut]);
};
