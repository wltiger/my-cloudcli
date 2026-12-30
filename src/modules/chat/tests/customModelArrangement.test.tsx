import assert from 'node:assert/strict';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import type { CustomProviderModelInput, LLMProvider, ProviderModelOption, ProviderModelsDefinition } from '@/shared/types';

import '@/modules/i18n';

const { setModelOrder, setModelDisabled } = vi.hoisted(() => ({ setModelOrder: vi.fn(), setModelDisabled: vi.fn() }));

vi.mock('@/shared/api', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  api: { providers: { setModelOrder, setModelDisabled }, user: { savePreferences: async () => ({ ok: true }) } },
}));

const { default: ModelLibraryPanel } = await import('@/modules/chat/modals/ModelLibraryPanel');

const custom = (recordId: number, value: string, extra: Partial<ProviderModelOption> = {}): ProviderModelOption => ({
  recordId, value, label: value.toUpperCase(), isCustom: true, ...extra,
});

const initialModels = [
  custom(1, 'glm[1m]', {
    baseUrl: 'http://gateway.test',
    apiKey: 'secret',
    contextWindow: 262_144,
    systemPrompt: 'Be brief.',
    effort: { default: 'low', values: [{ value: 'low' }, { value: 'high' }] },
  }),
  custom(2, 'kimi'),
  custom(3, 'qwen'),
];

let models: ProviderModelOption[];
const create = vi.fn(async (_provider: LLMProvider, _input: CustomProviderModelInput) => {});

const catalog = (options: ProviderModelOption[]): ProviderModelsDefinition => ({
  OPTIONS: [{ value: 'opus', label: 'Opus', isCustom: false }, ...options],
  DEFAULT: 'opus',
  EFFORT_LEVELS: ['low', 'medium', 'high'],
});
const answer = () => ({ ok: true, json: async () => ({ success: true, data: { models: catalog(models) } }) });

function Library() {
  const [current, setCurrent] = useState(() => catalog(models));
  const nothing = async () => {};
  return (
    <ModelLibraryPanel
      initialProvider="claude"
      providerModelCatalog={{ claude: current, codex: { ...current, OPTIONS: [custom(9, 'gpt')] } }}
      actions={{
        create,
        update: nothing,
        remove: nothing,
        setCustomModelsOnly: nothing,
        refresh: nothing,
        applyCatalog: (_provider, next) => setCurrent(next),
      }}
    />
  );
}

const shownOrder = () => screen.getAllByLabelText(/^Show .* in model pickers$/).map((box) => (
  box.getAttribute('aria-label')?.replace(/^Show (.*) in model pickers$/, '$1')
));

beforeEach(() => {
  models = initialModels;
  create.mockClear();
  setModelOrder.mockReset().mockImplementation(async (_provider: string, recordIds: number[]) => {
    models = recordIds.map((id) => models.find((model) => model.recordId === id)!);
    return answer();
  });
  setModelDisabled.mockReset().mockImplementation(async (_provider: string, recordId: number, isDisabled: boolean) => {
    models = models.map((model) => (model.recordId === recordId ? { ...model, isDisabled } : model));
    return answer();
  });
});

afterEach(cleanup);

test('the buttons move a model up, down and to the top, and stop at the ends', async () => {
  render(<Library />);
  assert.equal((screen.getByLabelText('Move GLM[1M] up') as HTMLButtonElement).disabled, true);
  assert.equal((screen.getByLabelText('Move QWEN down') as HTMLButtonElement).disabled, true);

  fireEvent.click(screen.getByLabelText('Move QWEN to the top'));
  await waitFor(() => assert.deepEqual(shownOrder(), ['QWEN', 'GLM[1M]', 'KIMI']));
  fireEvent.click(screen.getByLabelText('Move QWEN down'));
  await waitFor(() => assert.deepEqual(shownOrder(), ['GLM[1M]', 'QWEN', 'KIMI']));
  assert.deepEqual(setModelOrder.mock.calls, [['claude', [3, 1, 2]], ['claude', [1, 3, 2]]]);
});

test('a model is switched off and on, and a refused change says why on its own tab only', async () => {
  render(<Library />);
  const box = () => screen.getByLabelText('Show KIMI in model pickers') as HTMLInputElement;
  fireEvent.click(box());
  await waitFor(() => assert.equal(box().checked, false));
  assert.deepEqual(setModelDisabled.mock.calls[0], ['claude', 2, true]);

  setModelDisabled.mockResolvedValueOnce({
    ok: false, status: 404, json: async () => ({ success: false, error: { message: 'Model not found.' } }),
  });
  await waitFor(() => assert.equal(box().disabled, false));
  fireEvent.click(box());
  await screen.findByText('Model not found.');
  fireEvent.click(screen.getByRole('button', { name: /Codex/ }));
  assert.ok(!screen.queryByText('Model not found.'));
});

test('a Claude copy starts with everything the model has, under the next free variant ID', async () => {
  models = [...initialModels, custom(4, 'glm[1m]#2')];
  render(<Library />);
  fireEvent.click(screen.getByLabelText('Copy GLM[1M]'));

  assert.equal((screen.getByLabelText('Model name') as HTMLInputElement).value, 'GLM[1M] copy');
  assert.equal((screen.getByLabelText('Model ID') as HTMLInputElement).value, 'glm[1m]#3');
  assert.ok(screen.getByText(/^Sent as "glm\[1m\]"/));

  fireEvent.click(screen.getByRole('button', { name: 'Add model' }));
  await waitFor(() => assert.equal(create.mock.calls.length, 1));
  assert.deepEqual(create.mock.calls[0], ['claude', {
    model: 'GLM[1M] copy',
    id: 'glm[1m]#3',
    baseUrl: 'http://gateway.test',
    apiKey: 'secret',
    contextWindow: 262_144,
    systemPrompt: 'Be brief.',
    effort: { values: ['low', 'high'], default: 'low' },
  }]);
});

test('a copy for another provider keeps the ID for the user to change', () => {
  render(<Library />);
  fireEvent.click(screen.getByRole('button', { name: /Codex/ }));
  fireEvent.click(screen.getByLabelText('Copy GPT'));
  assert.equal((screen.getByLabelText('Model ID') as HTMLInputElement).value, 'gpt');
});

test('the default level is chosen from the ticked ones', async () => {
  render(<Library />);
  assert.ok(!screen.queryByLabelText('Default level'));
  fireEvent.change(screen.getByLabelText('Model name'), { target: { value: 'New' } });
  fireEvent.change(screen.getByLabelText('Model ID'), { target: { value: 'new' } });
  fireEvent.click(screen.getByRole('button', { name: 'high' }));
  fireEvent.click(screen.getByRole('button', { name: 'medium' }));
  fireEvent.change(screen.getByLabelText('Default level'), { target: { value: 'high' } });
  // Unticking the chosen level takes the default away with it.
  fireEvent.click(screen.getByRole('button', { name: 'high' }));
  assert.equal((screen.getByLabelText('Default level') as HTMLSelectElement).value, '');
  fireEvent.click(screen.getByRole('button', { name: 'high' }));

  fireEvent.click(screen.getByRole('button', { name: 'Add model' }));
  await waitFor(() => assert.equal(create.mock.calls.length, 1));
  assert.deepEqual(create.mock.calls[0][1].effort, { values: ['medium', 'high'], default: 'high' });
});
