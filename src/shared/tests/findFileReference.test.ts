import assert from 'node:assert/strict';

import { afterEach, test, vi } from 'vitest';

import { findFileReference } from '@/shared/api';

/** Whatever goes wrong, a path that cannot be placed is "not found", never an error in the click that asked. */

const NOT_FOUND = { path: null, type: null };
const stubFetch = (answer: () => Promise<Response>) => {
  const fetchStub = vi.fn(answer);
  vi.stubGlobal('fetch', fetchStub);
  return fetchStub;
};

afterEach(() => vi.unstubAllGlobals());

test('the answer of the server is handed on', async () => {
  const fetchStub = stubFetch(async () => Response.json({ path: 'D:\\a b.md', type: 'file' }));
  assert.deepEqual(await findFileReference('p1', 'a b.md'), { path: 'D:\\a b.md', type: 'file' });
  assert.match(String((fetchStub.mock.calls as unknown[][])[0][0]), /\/projects\/p1\/resolve\?reference=a(%20|\+)b\.md$/);
});

test('a refusal, a dead connection and a missing project read as not found', async () => {
  stubFetch(async () => Response.json({ error: 'no' }, { status: 403 }));
  assert.deepEqual(await findFileReference('p1', '//host/a'), NOT_FOUND);
  stubFetch(async () => { throw new TypeError('Failed to fetch'); });
  assert.deepEqual(await findFileReference('p1', 'a.md'), NOT_FOUND);
  const fetchStub = stubFetch(async () => Response.json({}));
  assert.deepEqual(await findFileReference(undefined, 'a.md'), NOT_FOUND);
  assert.equal(fetchStub.mock.calls.length, 0);
});
