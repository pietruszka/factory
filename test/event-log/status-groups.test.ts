import { expect, test } from 'vitest';

import { isLive, RUN_STATUSES, startsNewRun } from '../../src/event-log/schema.js';

test('live statuses are the working phases, changes_requested included', () => {
  expect(RUN_STATUSES.filter((status) => isLive(status))).toEqual([
    'preflight', 'routing', 'planning', 'building', 'gating', 'verifying', 'reviewing', 'opening_pr',
    'reproducing', 'drafting', 'context', 'grilling', 'mockup', 'changes_requested',
  ]);
});

test('only a finished run that did not pass starts a new run', () => {
  expect(RUN_STATUSES.filter((status) => startsNewRun(status))).toEqual(['approved', 'refused', 'breach', 'abandoned']);
  expect(startsNewRun(undefined)).toBe(false);
});
