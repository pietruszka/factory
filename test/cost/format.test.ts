import { expect, test } from 'vitest';
import { formatUsd, formatUsdCents } from '../../src/cost/format.js';

test('the Inspector figure is whole cents, half up', () => {
  expect([0.326072, 15.93768, 1.5, 0.0042, 0.0049, 0.005, 0.0099, 1.005].map(formatUsdCents)).toEqual(
    ['$0.33', '$15.94', '$1.50', '$0.00', '$0.00', '$0.01', '$0.01', '$1.01'],
  );
});

test('the CLI figure keeps its precision', () => {
  expect([0.326072, 15.93768, 1.5, 0.0042].map(formatUsd)).toEqual(['$0.326072', '$15.93768', '$1.50', '$0.0042']);
});
