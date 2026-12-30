import assert from 'node:assert/strict';

import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import type { LLMProvider, Project, ProviderModelsDefinition } from '@/shared/types';
import { readUserPreference, resetUserPreferences, writeUserPreference } from '@/shared/userSettings';

import '@/modules/i18n';

const { authStatus, okJson } = vi.hoisted(() => ({
  authStatus: { claude: true, codex: true } as Record<string, boolean>,
  okJson: (data: unknown) => ({ ok: true, json: async () => data }),
}));

const CLAUDE: ProviderModelsDefinition = {
  OPTIONS: [
    { value: 'sonnet', label: 'Sonnet', effort: { values: [{ value: 'low' }, { value: 'high' }] } },
    { value: 'glm#translator', label: 'GLM translator', isCustom: true, effort: { values: [{ value: 'max' }] } },
    { value: 'off', label: 'Switched off', isCustom: true, isDisabled: true },
  ],
  DEFAULT: 'sonnet',
};
const CODEX: ProviderModelsDefinition = {
  OPTIONS: [{ value: 'gpt-6', label: 'GPT-6', effort: { values: [{ value: 'medium' }] } }],
  DEFAULT: 'gpt-6',
};

vi.mock('@/shared/api', () => ({
  api: {
    user: {
      preferences: async () => okJson({ preferences: {} }),
      savePreferences: async () => okJson({ preferences: {} }),
    },
    providers: {
      models: async (provider: string) => okJson({
        success: true,
        data: provider === 'claude' ? { models: CLAUDE } : provider === 'codex' ? { models: CODEX } : null,
      }),
      capabilities: async () => okJson({ success: true, data: null }),
      projectSelection: async () => okJson({
        success: true, data: { model: 'sonnet', effort: 'low', permissionMode: 'default' },
      }),
    },
  },
}));

vi.mock('@/modules/provider-auth', () => ({
  useProviderAuthStatus: () => ({
    providerAuthStatus: Object.fromEntries(
      Object.entries(authStatus).map(([provider, authenticated]) => [provider, { authenticated, loading: false }]),
    ),
    refreshProviderAuthStatuses: async () => {},
  }),
}));

const { default: ProviderSelectionEmptyState } = await import('@/modules/chat/transcript/ProviderSelectionEmptyState');
const { useChatProviderState } = await import('@/modules/chat/hooks/useChatProviderState');
const { renameModelInPresets } = await import('@/modules/chat/utils/modelPresets');

const translator = { provider: 'claude', model: 'glm#translator', effort: 'max' };
const sonnet = { provider: 'claude', model: 'sonnet', effort: 'default' };
const gpt = { provider: 'codex', model: 'gpt-6', effort: 'medium' };

const setProvider = vi.fn();
const onApplyModelPreset = vi.fn();

const renderPage = (current: { provider: LLMProvider; model: string; effort: string }) => render(
  <ProviderSelectionEmptyState
    selectedSession={null}
    currentSessionId={null}
    provider={current.provider}
    setProvider={setProvider}
    textareaRef={{ current: null }}
    providerModels={{ claude: '', codex: '', cursor: '', opencode: '', antigravity: '', [current.provider]: current.model }}
    setProviderModel={() => {}}
    currentEffort={current.effort}
    onApplyModelPreset={onApplyModelPreset}
    providerModelCatalog={{ claude: CLAUDE, codex: CODEX }}
    providerModelActions={{} as never}
    providerModelsLoading={false}
    tasksEnabled={false}
    isTaskMasterInstalled={null}
    setInput={() => {}}
  />,
);

const saved = () => readUserPreference<unknown[]>('modelPresets', []);
const list = () => screen.getByRole('region', { name: 'Presets' });

beforeEach(() => {
  localStorage.clear();
  resetUserPreferences();
  setProvider.mockClear();
  onApplyModelPreset.mockClear();
  authStatus.claude = true;
  authStatus.codex = true;
  vi.stubGlobal('ResizeObserver', class {
    observe() {}

    unobserve() {}

    disconnect() {}
  });
  Element.prototype.scrollIntoView = () => undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('the star saves the combination on the card, and takes it out again', () => {
  renderPage(translator as never);
  assert.ok(!screen.queryByRole('region', { name: 'Presets' }));

  fireEvent.click(screen.getByLabelText('Save this combination as a preset'));
  assert.deepEqual(saved(), [{ ...translator, label: 'GLM translator' }]);
  assert.ok(within(list()).getByText('GLM translator'));
  assert.ok(within(list()).getByText('· max'));

  fireEvent.click(screen.getByLabelText('Remove this combination from your presets'));
  assert.deepEqual(saved(), []);
});

test('one tap picks agent, model and effort', () => {
  writeUserPreference('modelPresets', [translator, gpt]);
  renderPage(translator as never);

  fireEvent.click(within(list()).getByText('GPT-6'));
  assert.deepEqual(setProvider.mock.calls, [['codex']]);
  assert.deepEqual(onApplyModelPreset.mock.calls, [[gpt]]);
});

test('managing puts presets in order and removes them', () => {
  writeUserPreference('modelPresets', [translator, sonnet, gpt]);
  renderPage(translator as never);
  fireEvent.click(within(list()).getByText('Manage'));

  fireEvent.click(screen.getByLabelText('Move GPT-6 · medium to the top'));
  assert.deepEqual(saved(), [gpt, translator, sonnet]);
  fireEvent.click(screen.getByLabelText('Move GPT-6 · medium down'));
  assert.deepEqual(saved(), [translator, gpt, sonnet]);
  fireEvent.click(screen.getByLabelText('Remove GPT-6 · medium'));
  assert.deepEqual(saved(), [translator, sonnet]);
});

test('a preset that cannot be used says why and cannot be tapped, but stays', () => {
  authStatus.codex = false;
  const presets = [
    gpt,
    { provider: 'claude', model: 'deleted', effort: 'default' },
    { provider: 'claude', model: 'off', effort: 'default' },
    { provider: 'claude', model: 'sonnet', effort: 'max' },
  ];
  writeUserPreference('modelPresets', presets);
  renderPage(translator as never);

  for (const reason of ['Not signed in', 'Model not found', 'Model switched off', 'Level not available']) {
    const button = within(list()).getByText(reason).closest('button') as HTMLButtonElement;
    assert.equal(button.disabled, true, reason);
  }
  assert.deepEqual(saved(), presets);
});

test('the model picker lists the presets first and closes on a pick', async () => {
  writeUserPreference('modelPresets', [gpt]);
  renderPage(translator as never);
  fireEvent.click(screen.getByRole('button', { name: /Click to change model/ }));

  const dialog = await screen.findByRole('dialog');
  const options = within(dialog).getAllByRole('option');
  assert.match(options[0].textContent ?? '', /^GPT-6· medium$/);
  assert.ok(!within(dialog).queryByText('Switched off'), 'a switched-off model is not offered');
  fireEvent.click(options[0]);
  assert.deepEqual(onApplyModelPreset.mock.calls, [[gpt]]);
  await waitFor(() => assert.ok(!screen.queryByRole('dialog')));
});

test('a preset replaces both the model and the effort a new chat takes from its project', async () => {
  const project = { projectId: 'p1', displayName: 'repo', fullPath: '/repo' } as Project;
  const { result } = renderHook(() => useChatProviderState({
    selectedSession: null, selectedProject: project, newSessionTrigger: 0, currentSessionId: null,
  }));
  await waitFor(() => assert.equal(result.current.currentProviderEffort, 'low'));

  act(() => result.current.applyModelPreset(translator as never));
  assert.equal(result.current.currentProviderModel, 'glm#translator');
  assert.equal(result.current.currentProviderEffort, 'max');

  act(() => {
    result.current.setProvider('codex');
    result.current.applyModelPreset(gpt as never);
  });
  await waitFor(() => assert.equal(result.current.currentProviderEffort, 'medium'));
  assert.equal(result.current.provider, 'codex');
  // Outlasts the project's own selection for the new provider arriving late.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  assert.equal(result.current.currentProviderModel, 'gpt-6');
  assert.equal(result.current.currentProviderEffort, 'medium');
});

test('presets follow a custom model whose ID is edited', () => {
  writeUserPreference('modelPresets', [translator, gpt]);
  renameModelInPresets('claude', 'glm#translator', 'glm#zh');
  assert.deepEqual(saved(), [{ ...translator, model: 'glm#zh' }, gpt]);
});
