import { expect, test } from 'vitest';

import { reproCheck } from '../../src/verify/verifier.js';

const GREEN = { ok: true, note: 'exit 0' };

test.each([
  ['the same hash', 'a1', 'a1', { item: 'repro-unchanged', ok: true }],
  ['another hash', 'a1', 'b2', { item: 'repro-unchanged', ok: false, note: 'test/a.test.ts changed since it was frozen' }],
  ['no file', 'a1', undefined, { item: 'repro-unchanged', ok: false, note: 'test/a.test.ts is missing' }],
  ['no record', undefined, 'a1', { item: 'repro-unchanged', ok: false, note: 'test/a.test.ts was not frozen' }],
])('repro-unchanged with %s', (_, frozen, present, row) => {
  expect(reproCheck({ path: 'test/a.test.ts', frozen, present, green: GREEN })).toEqual([row, { item: 'repro-green', ok: true, note: 'exit 0' }]);
});
