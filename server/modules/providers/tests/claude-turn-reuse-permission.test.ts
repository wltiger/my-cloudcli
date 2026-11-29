import assert from 'node:assert/strict';
import test from 'node:test';

import { mapCliOptionsToSDK } from '@/modules/providers/list/claude/claude-runtime.provider.js';
import { buildTurnSettingsFingerprint } from '@/modules/providers/list/claude/claude-turn-reuse.js';

const fingerprintOf = (options: Record<string, unknown>) =>
  buildTurnSettingsFingerprint(mapCliOptionsToSDK({ cwd: '/workspace/demo', ...options }));

// A chat turn's 'default' leaves the mode to the user's settings, which may bypass approvals;
// an Agent API turn that enforces 'default' asks for manual approval. A held process started
// one way must not take a turn asking for the other.
test('a held chat-default process is not reused for an enforced default, nor the reverse', () => {
  const chatDefault = fingerprintOf({ permissionMode: 'default' });
  const enforcedDefault = fingerprintOf({ permissionMode: 'default', enforcePermissionMode: true });

  assert.notEqual(chatDefault, enforcedDefault);
});

test('turns that ask for the same thing still share a process', () => {
  assert.equal(fingerprintOf({ permissionMode: 'default' }), fingerprintOf({}));
  assert.equal(
    fingerprintOf({ permissionMode: 'default', enforcePermissionMode: true }),
    fingerprintOf({ permissionMode: 'default', enforcePermissionMode: true }),
  );
  // A non-default mode is adopted live, so it does not split the fingerprint.
  assert.equal(fingerprintOf({ permissionMode: 'acceptEdits' }), fingerprintOf({ permissionMode: 'default' }));
});
