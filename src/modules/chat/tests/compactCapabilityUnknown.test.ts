import assert from 'node:assert/strict';

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { resetUserPreferences } from '@/shared/userSettings';

/**
 * Fork entry 22: the Compact capability has three states, not two. Until the
 * capability matrix has answered — or when its request failed — it is not
 * known whether the provider compacts, and that is reported as `null`, apart
 * from a known `false`. The entry points stay hidden either way, but the
 * composer refuses a typed `/compact` in a chat with no session unless the
 * provider is known not to compact (see compactEntryPoints.test.ts).
 */

const okJson = (data: unknown) => Promise.resolve({
  ok: true,
  json: async () => data,
});

const MATRIX = {
  success: true,
  data: {
    providers: [
      { provider: 'claude', permissionModes: ['default'], defaultPermissionMode: 'default', supportsCompact: true },
      { provider: 'codex', permissionModes: ['default'], defaultPermissionMode: 'default', supportsCompact: true },
      { provider: 'cursor', permissionModes: ['default'], defaultPermissionMode: 'default', supportsCompact: false },
      // An entry without the field is a known answer: unsupported.
      { provider: 'opencode', permissionModes: ['default'], defaultPermissionMode: 'default' },
    ],
  },
};

// Held until a test answers it, so the state before the matrix loads can be seen.
let answerCapabilities: (outcome: 'loaded' | 'failed') => void = () => undefined;

vi.mock('@/shared/api', () => ({
  api: {
    user: {
      preferences: () => okJson({ success: true, preferences: {} }),
      savePreferences: () => okJson({ success: true, preferences: {} }),
    },
    providers: {
      models: () => okJson({ success: true, data: null }),
      capabilities: () => new Promise((resolve, reject) => {
        answerCapabilities = (outcome) => (outcome === 'loaded'
          ? resolve({ ok: true, json: async () => MATRIX })
          : reject(new Error('offline')));
      }),
      sessionActiveModel: () => okJson({ success: true, data: null }),
      setSessionActiveModel: () => okJson({ success: true, data: null }),
      setSessionActiveEffort: () => okJson({ success: true, data: null }),
      createModel: () => okJson({ success: true, data: null }),
      updateModel: () => okJson({ success: true, data: null }),
      removeModel: () => okJson({ success: true, data: null }),
    },
  },
}));

type ProviderState = { currentProviderSupportsCompact: boolean | null; setProvider: (provider: string) => void };

const renderProviderState = async () => {
  const { useChatProviderState } = await import('@/modules/chat/hooks/useChatProviderState');
  return renderHook(() =>
    useChatProviderState({ selectedSession: null, selectedProject: null }) as unknown as ProviderState,
  );
};

beforeEach(() => {
  localStorage.clear();
  resetUserPreferences();
  answerCapabilities = () => undefined;
});

afterEach(() => {
  vi.resetModules();
});

test('the Compact capability is unknown, not false, before the matrix has loaded', async () => {
  const { result } = await renderProviderState();

  assert.equal(result.current.currentProviderSupportsCompact, null);
});

test('once the matrix loads it is a known yes or no for the active provider', async () => {
  const { result } = await renderProviderState();
  await act(async () => { answerCapabilities('loaded'); });

  await waitFor(() => assert.equal(result.current.currentProviderSupportsCompact, true, 'claude compacts'));

  act(() => { result.current.setProvider('codex'); });
  assert.equal(result.current.currentProviderSupportsCompact, true, 'codex compacts');

  act(() => { result.current.setProvider('cursor'); });
  assert.equal(result.current.currentProviderSupportsCompact, false, 'cursor does not');

  act(() => { result.current.setProvider('opencode'); });
  assert.equal(result.current.currentProviderSupportsCompact, false, 'a missing field is a known no');
});

test('a failed capabilities request leaves it unknown', async () => {
  const { result } = await renderProviderState();
  await act(async () => {
    answerCapabilities('failed');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  assert.equal(result.current.currentProviderSupportsCompact, null);
});
