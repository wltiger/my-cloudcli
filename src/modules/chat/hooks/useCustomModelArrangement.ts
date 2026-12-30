import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import type { LLMProvider, ProviderModelActions, ProviderModelOption, ProviderModelsDefinition } from '@/shared/types';
import { moveItem } from '@/modules/chat/utils/moveItem';

type UseCustomModelArrangementResult = {
  /** A change is being saved; the next one has to wait for the catalog it returns. */
  arranging: boolean;
  arrangeError: string | null;
  move: (from: number, to: number) => Promise<void>;
  setDisabled: (option: ProviderModelOption, disabled: boolean) => Promise<void>;
};

/** Saves the order and the on/off switch of one provider's custom models. Used by ModelLibraryPanel. */
export function useCustomModelArrangement(
  provider: LLMProvider,
  customModels: ProviderModelOption[],
  applyCatalog: ProviderModelActions['applyCatalog'],
): UseCustomModelArrangementResult {
  const { t } = useTranslation('chat');
  // Blocks the next change until the catalog it has to start from is here.
  const [arranging, setArranging] = useState(false);
  // Kept with its provider: a failure must not show under another tab.
  const [failure, setFailure] = useState<{ provider: LLMProvider; message: string } | null>(null);

  const save = async (request: Promise<Response>) => {
    setArranging(true);
    setFailure(null);
    try {
      const response = await request;
      const body = await readApiJson<{ data?: { models?: ProviderModelsDefinition } }>(response);
      if (!body.data?.models) {
        throw new Error(t('modelLibrary.arrangeFailed'));
      }
      applyCatalog(provider, body.data.models);
    } catch (error) {
      setFailure({ provider, message: error instanceof Error ? error.message : t('modelLibrary.arrangeFailed') });
    } finally {
      setArranging(false);
    }
  };

  return {
    arranging,
    arrangeError: failure?.provider === provider ? failure.message : null,
    move: (from, to) => save(api.providers.setModelOrder(
      provider,
      moveItem(customModels, from, to).flatMap((option) => option.recordId ?? []),
    )),
    setDisabled: (option, disabled) => save(api.providers.setModelDisabled(provider, option.recordId ?? 0, disabled)),
  };
}
