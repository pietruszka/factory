import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';

import { FactoryError } from '../../src/platform/errors.js';
import { approvalHash } from '../../src/run-folder/progress.js';
import {
  openPlanApproval,
  readApprovalFacts,
  readPlanApproval,
  recordApproval,
  voidApproval,
} from '../../src/run-state/approval.js';
import { cleanupRunStateTest, runStateFixture } from '../support/run-state.js';

afterEach(cleanupRunStateTest);

const PLAN = '# Plan\n\nExample plan.\n';
const EDITED = '# Plan\n\nEdited plan.\n';
const APPROVER = 'user';
const CLIENT = 'cli';

function lookup(state: ReturnType<typeof runStateFixture>) {
  return {
    env: state.context.env,
    reader: state.fx.reader,
    repo: 'example-frontend',
    ticket: 'FE-123',
    runId: 'run-1',
  };
}

test('a plan with no approval is missing and not current', () => {
  const state = runStateFixture();
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), PLAN);

  const write = openPlanApproval(state.run);
  const read = readPlanApproval(lookup(state));

  expect(write.currency()).toBe('missing');
  expect(write.isCurrent()).toBe(false);
  expect(read.currency()).toBe('missing');
  expect(read.isCurrent()).toBe(false);
});

test('record writes a current approval that the read handle also sees', () => {
  const state = runStateFixture();
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), PLAN);
  const hash = approvalHash(PLAN);

  const write = openPlanApproval(state.run);
  write.record({ approver: APPROVER, client: CLIENT });
  const read = readPlanApproval(lookup(state));

  expect(write.currency()).toBe('current');
  expect(write.isCurrent()).toBe(true);
  expect(write.planHash).toBe(hash);
  expect(write.approver).toBe(APPROVER);
  expect(write.client).toBe(CLIENT);
  expect(read.currency()).toBe('current');
  expect(read.isCurrent()).toBe(true);
  expect(read.planHash).toBe(hash);
  expect(read.approver).toBe(APPROVER);
  expect(read.client).toBe(CLIENT);
});

test('editing plan.md after record makes the approval stale', () => {
  const state = runStateFixture();
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), PLAN);
  const write = openPlanApproval(state.run);
  write.record({ approver: APPROVER, client: CLIENT });
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), EDITED);

  expect(write.currency()).toBe('stale');
  expect(write.isCurrent()).toBe(false);
  expect(readPlanApproval(lookup(state)).currency()).toBe('stale');
  try {
    write.assertCurrent();
    expect.unreachable();
  } catch (error) {
    expect(error).toBeInstanceOf(FactoryError);
    expect((error as FactoryError).code).toBe('plan_changed_since_approval');
  }
});

test('void removes plan.approved and leaves the approvals row', () => {
  const state = runStateFixture();
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), PLAN);
  const write = openPlanApproval(state.run);
  write.record({ approver: APPROVER, client: CLIENT });

  write.void();

  expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'plan.approved'))).toBe(false);
  expect(state.rows('SELECT plan_hash, approver, client FROM approvals WHERE run_id = ?', 'run-1')).toEqual([
    { plan_hash: approvalHash(PLAN), approver: APPROVER, client: CLIENT },
  ]);
  // File gone and the row remains: same rule as approvalCurrencyOf, so this is stale rather than missing.
  expect(write.currency()).toBe('stale');
  expect(readPlanApproval(lookup(state)).currency()).toBe('stale');
});

test('bag wrappers still record facts and void the approval file', () => {
  const state = runStateFixture();
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), PLAN);
  const recorded = recordApproval({
    env: state.context.env,
    deps: state.fx.deps,
    log: state.fx.log,
    repo: 'example-frontend',
    ticket: 'FE-123',
    runId: 'run-1',
    markdown: PLAN,
    approver: APPROVER,
    client: CLIENT,
  });

  expect(recorded.planHash).toBe(approvalHash(PLAN));
  expect(readApprovalFacts(join(state.runFolder, 'runs', 'run-1', 'plan.approved'))).toMatchObject({
    hash: recorded.planHash,
    approver: APPROVER,
    client: CLIENT,
  });
  expect(readPlanApproval(lookup(state)).isCurrent()).toBe(true);

  voidApproval({ env: state.context.env, repo: 'example-frontend', ticket: 'FE-123', runId: 'run-1' });
  expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'plan.approved'))).toBe(false);
});
