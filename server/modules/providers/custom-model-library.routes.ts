import express, { type Request, type Response } from 'express';

import { setCustomModelDisabled, setCustomModelOrder } from '@/modules/providers/services/custom-model-library.service.js';
import { providerModelsService } from '@/modules/providers/services/provider-models.service.js';
import type { LLMProvider } from '@/shared/types.js';
import { AppError, asyncHandler, createApiSuccessResponse } from '@/shared/index.js';

type CustomModelLibraryParsers = {
  parseProvider(value: unknown): LLMProvider;
  parseModelRecordId(value: unknown): number;
};

/**
 * Routes that arrange the custom models (order, on or off) and answer with the
 * provider's new catalog. Mounted by `provider.routes.ts`, which lends its own
 * path parsers.
 */
export const createCustomModelLibraryRouter = ({
  parseProvider,
  parseModelRecordId,
}: CustomModelLibraryParsers): express.Router => {
  const router = express.Router();

  const sendCatalog = async (res: Response, provider: LLMProvider): Promise<void> => {
    const models = await providerModelsService.getProviderModels(provider);
    res.json(createApiSuccessResponse({ provider, models }));
  };

  router.put('/:provider/models/order', asyncHandler(async (req: Request, res: Response) => {
    const provider = parseProvider(req.params.provider);
    const recordIds: unknown = req.body?.recordIds;
    if (!Array.isArray(recordIds)
      || !recordIds.every((id) => Number.isSafeInteger(id))
      || new Set(recordIds).size !== recordIds.length) {
      throw new AppError('recordIds must be an array of different model record ids.', {
        code: 'INVALID_MODEL_ORDER',
        statusCode: 400,
      });
    }
    setCustomModelOrder(provider, recordIds);
    await sendCatalog(res, provider);
  }));

  router.put('/:provider/models/:recordId/disabled', asyncHandler(async (req: Request, res: Response) => {
    const provider = parseProvider(req.params.provider);
    const recordId = parseModelRecordId(req.params.recordId);
    const disabled: unknown = req.body?.disabled;
    if (typeof disabled !== 'boolean') {
      throw new AppError('disabled must be a boolean.', { code: 'INVALID_MODEL_DISABLED', statusCode: 400 });
    }
    setCustomModelDisabled(provider, recordId, disabled);
    await sendCatalog(res, provider);
  }));

  return router;
};
