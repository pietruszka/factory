import { expect, test } from 'vitest';

import { byteSize } from '../../ui/format';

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
