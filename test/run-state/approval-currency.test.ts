import { expect, test } from 'vitest';

import { approvalCurrencyOf, type ApprovalFacts } from '../../src/run-state/approval.js';

const HASH = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);

const FACTS: ApprovalFacts = {
  hash: HASH,
  approver: 'operator',
  client: 'cli',
  approved_at: '2026-12-01T11:04:02.000Z',
};

test('no file and no rows is missing', () => {
  expect(approvalCurrencyOf({ planHash: HASH, file: null, rows: [] })).toBe('missing');
});

test('a file whose hash matches the plan and a row is current', () => {
  expect(approvalCurrencyOf({ planHash: HASH, file: FACTS, rows: [{ hash: HASH }] })).toBe('current');
});

test('a file whose hash differs from the plan is stale', () => {
  expect(approvalCurrencyOf({ planHash: OTHER, file: FACTS, rows: [{ hash: HASH }] })).toBe('stale');
});

test('a row with no file is stale', () => {
  expect(approvalCurrencyOf({ planHash: HASH, file: null, rows: [{ hash: HASH }] })).toBe('stale');
});
