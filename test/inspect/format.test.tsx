import { expect, test } from 'vitest';

import { byteSize, variant } from '../../ui/format';
import { matchesStatus } from '../../ui/views/run-list/display';

const MB = 1024 * 1024;

test.each([
  [0, '0 B'],
  [1023, '1023 B'],
  [1024, '1.0 KB'],
  [10 * 1024, '10 KB'],
  [MB - 1024, '1023 KB'],
  [MB, '1.0 MB'],
  [10 * MB, '10 MB'],
])('%d bytes reads %s', (bytes, label) => {
  expect(byteSize(bytes)).toBe(label);
});

test('a changes_requested run is live work with an amber badge', () => {
  expect(variant('changes_requested')).toBe('amber');
  expect(matchesStatus('changes_requested', 'active')).toBe(true);
});
