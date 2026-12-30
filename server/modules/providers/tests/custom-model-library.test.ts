import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';

import express, { type NextFunction, type Request, type Response } from 'express';

import {
  appConfigDb,
  closeConnection,
  getConnection,
  initializeDatabase,
  providerModelsDb,
} from '@/modules/database/index.js';
import { createCustomModelLibraryRouter } from '@/modules/providers/custom-model-library.routes.js';
import { toClaudeSentModelId } from '@/modules/providers/list/claude/claude-custom-endpoint.js';
import { mapCliOptionsToSDK } from '@/modules/providers/list/claude/claude-runtime.provider.js';
import { claudeModelRestrictionsService } from '@/modules/providers/services/claude-model-restrictions.service.js';
import {
  assertValidModelVariant,
  resolveCustomModelDefaultEffort,
} from '@/modules/providers/services/custom-model-endpoint.js';
import {
  setCustomModelDisabled,
  setCustomModelOrder,
} from '@/modules/providers/services/custom-model-library.service.js';
import { createProviderModelsService } from '@/modules/providers/services/provider-models.service.js';
import type { LLMProvider, ProviderModelsDefinition } from '@/shared/types.js';
import { AppError } from '@/shared/utils.js';

const BUILT_IN: ProviderModelsDefinition = {
  OPTIONS: [{ value: 'built-in', label: 'Built-in' }],
  DEFAULT: 'built-in',
};

const service = createProviderModelsService({
  resolveProvider: () => ({
    models: {
      getSupportedModels: async () => BUILT_IN,
      getCurrentActiveModel: async () => ({ model: 'built-in' }),
    },
  }),
});

let temporaryDirectory = '';
let previousDatabasePath: string | undefined;

before(async () => {
  temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), 'custom-model-library-'));
  previousDatabasePath = process.env.DATABASE_PATH;
  closeConnection();
  process.env.DATABASE_PATH = path.join(temporaryDirectory, 'auth.db');
  await writeFile(process.env.DATABASE_PATH, '');
  await initializeDatabase();
});

after(async () => {
  closeConnection();
  if (previousDatabasePath === undefined) {
    delete process.env.DATABASE_PATH;
  } else {
    process.env.DATABASE_PATH = previousDatabasePath;
  }
  await rm(temporaryDirectory, { recursive: true, force: true });
});

beforeEach(() => {
  getConnection().prepare('DELETE FROM provider_models').run();
  getConnection().prepare("DELETE FROM app_config WHERE key LIKE 'provider_models_%'").run();
});

const add = (id: string, provider: LLMProvider = 'claude') => (
  providerModelsDb.createCustomProviderModel(provider, { id, model: id.toUpperCase() }).recordId
);
const customValues = (catalog: ProviderModelsDefinition) => (
  catalog.OPTIONS.filter((option) => option.isCustom).map((option) => option.value)
);
const hasCode = (code: string) => (error: unknown) => error instanceof AppError && error.code === code;

test('the order the user sets is the order of the catalog, also for a later model', async () => {
  const [a, b, c] = ['a', 'b', 'c'].map((id) => add(id));
  setCustomModelOrder('claude', [c, a, b]);
  assert.deepEqual(customValues(await service.getProviderModels('claude')), ['c', 'a', 'b']);

  add('d');
  assert.deepEqual(customValues(await service.getProviderModels('claude')), ['c', 'a', 'b', 'd']);

  // A row the client did not know about keeps its place after the listed ones.
  setCustomModelOrder('claude', [b, c]);
  assert.deepEqual(customValues(await service.getProviderModels('claude')), ['b', 'c', 'a', 'd']);
});

test('ordering refuses a model of another provider and changes nothing', async () => {
  const a = add('a');
  const b = add('b');
  const foreign = add('x', 'codex');
  assert.throws(() => setCustomModelOrder('claude', [b, foreign, a]), hasCode('MODEL_NOT_FOUND'));
  assert.deepEqual(customValues(await service.getProviderModels('claude')), ['a', 'b']);
});

test('a switched-off model stays in the catalog, marked, and can be switched on again', async () => {
  add('a');
  const b = add('b');
  setCustomModelDisabled('claude', b, true);
  setCustomModelDisabled('claude', b, true);

  const read = async () => (await service.getProviderModels('claude')).OPTIONS
    .filter((option) => option.isCustom)
    .map((option) => [option.value, option.isDisabled ?? false]);
  assert.deepEqual(await read(), [['a', false], ['b', true]]);

  setCustomModelDisabled('claude', b, false);
  assert.deepEqual(await read(), [['a', false], ['b', false]]);
  assert.throws(() => setCustomModelDisabled('claude', 9999, true), hasCode('MODEL_NOT_FOUND'));
});

test('"use only my models" defaults to the first model that is on, and needs one', async () => {
  const a = add('a');
  const b = add('b');
  await service.setCustomModelsOnly('claude', true);
  setCustomModelDisabled('claude', a, true);
  assert.equal((await service.getProviderModels('claude')).DEFAULT, 'b');

  setCustomModelDisabled('claude', b, true);
  const catalog = await service.getProviderModels('claude');
  assert.equal(catalog.DEFAULT, 'built-in');
  assert.ok(catalog.OPTIONS.some((option) => option.value === 'built-in'));
});

test('an unreadable setting switches nothing off', async () => {
  add('a');
  appConfigDb.set('provider_models_disabled:claude', '{broken');
  assert.ok((await service.getProviderModels('claude')).OPTIONS.every((option) => !option.isDisabled));
});

test('a copy under the same model name is sent without its suffix, with its own settings', async () => {
  const shared = { baseUrl: 'http://gateway.test', apiKey: 'key' };
  await service.createCustomModel('claude', { id: 'glm-5.3[1m]', model: 'GLM', ...shared });
  await service.createCustomModel('claude', {
    id: 'glm-5.3[1m]#translator', model: 'GLM translator', ...shared, systemPrompt: 'Translate.',
  });
  const effortModels = await service.getProviderModels('claude');

  const original = mapCliOptionsToSDK({ model: 'glm-5.3[1m]', effortModels });
  const copy = mapCliOptionsToSDK({ model: 'glm-5.3[1m]#translator', effortModels });
  assert.equal(original.model, 'glm-5.3[1m]');
  assert.equal(copy.model, 'glm-5.3[1m]');
  assert.equal(copy.systemPrompt, 'Translate.');
  assert.notEqual(original.systemPrompt, 'Translate.');
  assert.equal(copy.env.ANTHROPIC_BASE_URL, 'http://gateway.test');

  await assert.rejects(
    service.createCustomModel('claude', { id: 'glm-5.3[1m]#translator', model: 'Again' }),
    hasCode('MODEL_ID_ALREADY_EXISTS'),
  );
});

test('only a custom Claude model loses what follows the "#"', () => {
  const models: ProviderModelsDefinition = {
    OPTIONS: [{ value: 'odd#name', label: 'Odd' }, { value: 'mine#2', label: 'Mine', isCustom: true }],
    DEFAULT: 'odd#name',
  };
  assert.equal(toClaudeSentModelId('mine#2', models), 'mine');
  assert.equal(toClaudeSentModelId('odd#name', models), 'odd#name');
  assert.equal(toClaudeSentModelId('unknown#2', models), 'unknown#2');
  assert.equal(toClaudeSentModelId(undefined, models), undefined);

  assert.throws(() => assertValidModelVariant('claude', '#2'), hasCode('INVALID_MODEL_ID'));
  assert.doesNotThrow(() => assertValidModelVariant('codex', '#2'));
});

test('"Default" becomes the declared level on a custom model only', () => {
  const effort = { default: 'high', values: [{ value: 'low' }, { value: 'high' }] };
  const custom = { value: 'm', label: 'M', isCustom: true, effort };
  assert.equal(resolveCustomModelDefaultEffort('default', custom), 'high');
  assert.equal(resolveCustomModelDefaultEffort('low', custom), 'low');
  assert.equal(resolveCustomModelDefaultEffort('default', { ...custom, isCustom: false }), 'default');
  assert.equal(resolveCustomModelDefaultEffort('default', { value: 'm', label: 'M', isCustom: true }), undefined);
  assert.equal(resolveCustomModelDefaultEffort(undefined, custom), undefined);
});

test('the routes validate their bodies and answer with the new catalog', async () => {
  const a = add('a', 'cursor');
  const b = add('b', 'cursor');
  const app = express();
  app.use(express.json());
  app.use(createCustomModelLibraryRouter({
    parseProvider: (value) => value as LLMProvider,
    parseModelRecordId: Number,
  }));
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(error instanceof AppError ? error.statusCode : 500).json({ message: String(error) });
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const put = async (route: string, body: unknown) => {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/cursor/models/${route}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() as { data?: { models: ProviderModelsDefinition } } };
  };

  try {
    const ordered = await put('order', { recordIds: [b, a] });
    assert.equal(ordered.status, 200);
    assert.deepEqual(customValues(ordered.body.data!.models), ['b', 'a']);
    assert.equal((await put('order', { recordIds: [a, a] })).status, 400);
    assert.equal((await put('order', { recordIds: 'a' })).status, 400);

    const disabled = await put(`${a}/disabled`, { disabled: true });
    assert.equal(disabled.body.data!.models.OPTIONS.find((option) => option.recordId === a)?.isDisabled, true);
    assert.equal((await put(`${a}/disabled`, { disabled: 'yes' })).status, 400);
    assert.equal((await put('9999/disabled', { disabled: true })).status, 404);
  } finally {
    server.close();
  }
});

test('a copy of a model is restricted exactly like the model itself', () => {
  const options = ['opus', 'opus#2', 'sonnet#fast', 'gateway-model#2'].map((value) => ({ value, label: value }));
  const allowed = claudeModelRestrictionsService.filterOptions(
    options,
    { available: ['sonnet'], match: 'prefix', denied: [] },
  );
  assert.deepEqual(allowed.map((option) => option.value), ['sonnet#fast', 'gateway-model#2']);
});
