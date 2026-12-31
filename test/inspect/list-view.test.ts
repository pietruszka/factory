import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';

import { openEventLog, openEventLogReadOnly, type EventLog } from '../../src/event-log/open.js';
import type { RunInput } from '../../src/event-log/schema.js';
import { readListView } from '../../src/inspect/list-view.js';
import { createFakeProcessTable, type FakeProcessTable } from '../../src/ports/process-table.js';
import { listRuns } from '../../src/status/list-runs.js';
import { eventLogSandbox, openRaw, runInput, track, type EventLogSandbox } from '../support/event-log.js';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps.js';
import { aliveProcess, cleanupStatusTest, pointEnvAt } from '../support/status.js';

const DASH = '\u2013';
const CLOCK = '2026-03-09T00:00:00.000Z';

const PENDING = {
  router: 'pending',
  planner: 'pending',
  builder: 'pending',
  gates: 'pending',
  verifiers: 'pending',
  reviewer: 'pending',
} as const;

const ROUTE = {
  flow: 'A',
  tier: 'T2',
  size: 'S',
  clarity: 'clear',
  ui_involvement: 'none',
  contract_need: 'none',
  rule: 'example',
  decision: 'accept',
  reason: 'example',
  next: 'example',
  paths: [] as string[],
};

const GATE_FAIL = {
  command: 'npm test',
  exit_code: 1,
  timed_out: false,
  log_path: 'evidence/gates/test-1.log',
};

const GATE_OK = {
  command: 'npm test',
  exit_code: 0,
  timed_out: false,
  log_path: 'evidence/gates/test-2.log',
};

afterEach(cleanupStatusTest);

function home(): EventLogSandbox {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  return sb;
}

function openLog(sb: EventLogSandbox, start = CLOCK): { deps: FakeDeps; log: EventLog } {
  const deps = createFakeDeps({ start: Date.parse(start) });
  return { deps, log: track(openEventLog({ env: sb.env, deps })) };
}

function addRun(
  log: EventLog,
  fields: {
    runId: string;
    ticket: string;
    status: RunInput['status'];
    startedAt: string;
    endedAt?: string;
    flow?: string;
    tier?: string;
    capUsd?: number;
  },
): void {
  log.insertRun(runInput({
    run_id: fields.runId,
    ticket: fields.ticket,
    repo: 'example-frontend',
    flow: fields.flow ?? 'A',
    tier: fields.tier,
    status: fields.status,
    started_at: fields.startedAt,
    ended_at: fields.endedAt,
    cap_usd_effective: fields.capUsd,
  }));
}

async function view(sb: EventLogSandbox, nowIso: string, processTable: FakeProcessTable = createFakeProcessTable()) {
  const reader = track(openEventLogReadOnly({ env: sb.env }));
  const body = await readListView({
    reader,
    env: sb.env,
    nowMs: Date.parse(nowIso),
    nowIso,
    processTable,
  });
  return { reader, body };
}

test('returns run_id, repo, tier and started_at and keeps the list fields', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, {
    runId: 'run-101',
    ticket: 'FE-101',
    status: 'passed',
    startedAt: '2026-03-09T17:02:00.000Z',
    endedAt: '2026-03-09T17:02:30.000Z',
    tier: 'T1',
  });
  addRun(log, {
    runId: 'run-102',
    ticket: 'FE-102',
    status: 'killed',
    startedAt: '2026-03-01T00:00:00.000Z',
    flow: 'H',
  });
  log.close();

  const { body } = await view(sb, CLOCK);
  const first = body.runs.find((run) => run.run_id === 'run-101');
  const second = body.runs.find((run) => run.run_id === 'run-102');

  expect(first).toEqual({
    run_id: 'run-101',
    repo: 'example-frontend',
    tier: 'T1',
    ticket: 'FE-101',
    flow: 'A',
    status: 'passed',
    summary: null,
    cost: DASH,
    duration: '30s',
    tokens: DASH,
    step: null,
    attempt: null,
    next: null,
    last_event_at: '2026-03-09T17:02:00.000Z',
    started_at: '2026-03-09T17:02:00.000Z',
    stale: false,
    reason: null,
    refinement_line: null,
    cap_usd_effective: null,
    spent_usd: null,
    pr: null,
    fix_loops: { count: 0, cap: 2 },
    lanes: PENDING,
  });
  expect(second?.tier).toBeNull();
});

test("an open run's duration is the clock minus the start, and a finished run ignores the clock", async () => {
  const nowIso = '2026-03-09T00:09:12.000Z';
  const sb = home();
  const { log } = openLog(sb, nowIso);
  addRun(log, { runId: 'run-open', ticket: 'FE-201', status: 'building', startedAt: '2026-03-09T00:00:00.000Z' });
  addRun(log, {
    runId: 'run-done',
    ticket: 'FE-202',
    status: 'passed',
    startedAt: '2026-03-09T00:00:00.000Z',
    endedAt: '2026-03-09T00:03:10.000Z',
  });
  const live = aliveProcess(log, 'run-open', nowIso);
  log.close();

  const { body } = await view(sb, nowIso, live);
  expect(body.runs.find((run) => run.run_id === 'run-open')?.duration).toBe('9m 12s');
  expect(body.runs.find((run) => run.run_id === 'run-done')?.duration).toBe('3m 10s');
});

test('a route event and a running builder step set the six lane states', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-lanes', ticket: 'FE-301', status: 'building', startedAt: CLOCK });
  log.appendEvent({
    run_id: 'run-lanes',
    type: 'route',
    started_at: '2026-03-09T00:01:00.000Z',
    ended_at: '2026-03-09T00:01:03.000Z',
    payload: ROUTE,
  });
  log.upsertStep({
    run_id: 'run-lanes',
    step: 'implement',
    attempt: 1,
    role: 'builder',
    status: 'running',
    started_at: '2026-03-09T00:02:00.000Z',
  });
  log.appendEvent({ run_id: 'run-lanes', type: 'note', started_at: '2026-03-09T00:03:00.000Z', payload: { text: 'example' } });
  log.appendEvent({
    run_id: 'run-lanes',
    type: 'usage',
    role: 'implementer',
    started_at: '2026-03-09T00:04:00.000Z',
  });
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs.find((run) => run.run_id === 'run-lanes')?.lanes).toEqual({
    router: 'done',
    planner: 'pending',
    builder: 'running',
    gates: 'pending',
    verifiers: 'pending',
    reviewer: 'pending',
  });
});

test('a failed gate event sets lanes.gates to failed', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-gate', ticket: 'FE-401', status: 'passed', startedAt: CLOCK });
  log.appendEvent({
    run_id: 'run-gate',
    type: 'gate',
    status: 'failed',
    started_at: '2026-03-09T00:01:00.000Z',
    payload: GATE_FAIL,
  });
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs[0]?.lanes).toEqual({ ...PENDING, gates: 'failed' });
});

test('the latest gate event sets the gates lane', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-retry', ticket: 'FE-411', status: 'passed', startedAt: CLOCK });
  log.appendEvent({
    run_id: 'run-retry',
    type: 'gate',
    status: 'failed',
    started_at: '2026-03-09T00:01:00.000Z',
    payload: GATE_FAIL,
  });
  log.appendEvent({
    run_id: 'run-retry',
    type: 'gate',
    status: 'ok',
    started_at: '2026-03-09T00:05:00.000Z',
    payload: GATE_OK,
  });
  addRun(log, { runId: 'run-again', ticket: 'FE-412', status: 'passed', startedAt: CLOCK });
  log.appendEvent({
    run_id: 'run-again',
    type: 'gate',
    status: 'ok',
    started_at: '2026-03-09T00:01:00.000Z',
    payload: { ...GATE_OK, log_path: 'evidence/gates/test-1.log' },
  });
  log.appendEvent({
    run_id: 'run-again',
    type: 'gate',
    status: 'failed',
    started_at: '2026-03-09T00:05:00.000Z',
    payload: { ...GATE_FAIL, log_path: 'evidence/gates/test-2.log' },
  });
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs.find((run) => run.run_id === 'run-retry')?.lanes).toEqual({ ...PENDING, gates: 'done' });
  expect(body.runs.find((run) => run.run_id === 'run-again')?.lanes).toEqual({ ...PENDING, gates: 'failed' });
});

test('a later running step beats an earlier failed event on that lane', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-later-step', ticket: 'FE-421', status: 'verifying', startedAt: CLOCK });
  log.appendEvent({
    run_id: 'run-later-step',
    type: 'verifier',
    status: 'failed',
    started_at: '2026-03-09T00:01:00.000Z',
    payload: { verifier: 'ac_check', status: 'fail' },
  });
  log.upsertStep({
    run_id: 'run-later-step',
    step: 'verify-1',
    attempt: 1,
    role: 'verifier',
    status: 'running',
    started_at: '2026-03-09T00:04:00.000Z',
  });
  addRun(log, { runId: 'run-later-event', ticket: 'FE-422', status: 'verifying', startedAt: CLOCK });
  log.upsertStep({
    run_id: 'run-later-event',
    step: 'verify-1',
    attempt: 1,
    role: 'verifier',
    status: 'running',
    started_at: '2026-03-09T00:01:00.000Z',
  });
  log.appendEvent({
    run_id: 'run-later-event',
    type: 'verifier',
    status: 'failed',
    started_at: '2026-03-09T00:04:00.000Z',
    payload: { verifier: 'ac_check', status: 'fail' },
  });
  addRun(log, { runId: 'run-other-lane', ticket: 'FE-423', status: 'building', startedAt: CLOCK });
  log.appendEvent({
    run_id: 'run-other-lane',
    type: 'gate',
    status: 'failed',
    started_at: '2026-03-09T00:01:00.000Z',
    payload: GATE_FAIL,
  });
  log.upsertStep({
    run_id: 'run-other-lane',
    step: 'implement',
    attempt: 1,
    role: 'builder',
    status: 'running',
    started_at: '2026-03-09T00:04:00.000Z',
  });
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs.find((run) => run.run_id === 'run-later-step')?.lanes).toEqual({ ...PENDING, verifiers: 'running' });
  expect(body.runs.find((run) => run.run_id === 'run-later-event')?.lanes).toEqual({ ...PENDING, verifiers: 'failed' });
  expect(body.runs.find((run) => run.run_id === 'run-other-lane')?.lanes).toEqual({
    ...PENDING,
    gates: 'failed',
    builder: 'running',
  });
});

test('one fix loop and a revision count as 1 of cap 2', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-loops', ticket: 'FE-501', status: 'passed', startedAt: CLOCK });
  log.appendEvent({ run_id: 'run-loops', type: 'loop', started_at: '2026-03-09T00:01:00.000Z', payload: { kind: 'fix' } });
  log.appendEvent({ run_id: 'run-loops', type: 'loop', started_at: '2026-03-09T00:02:00.000Z', payload: { kind: 'revision' } });
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs[0]?.fix_loops).toEqual({ count: 1, cap: 2 });
});

test('gate fixes and verify fixes are not added: the kind with more counts', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run_0001', ticket: 'FE-123', status: 'needs_human', startedAt: CLOCK });
  for (const kind of ['fix', 'verify_fail', 'verify_fail'] as const) {
    log.appendEvent({ run_id: 'run_0001', type: 'loop', started_at: '2026-03-09T00:01:00.000Z', payload: { kind } });
  }
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs[0]?.fix_loops).toEqual({ count: 2, cap: 2 });
});

test('two verify-fail loops count as 2', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run_0001', ticket: 'FE-123', status: 'needs_human', startedAt: CLOCK });
  log.appendEvent({ run_id: 'run_0001', type: 'loop', started_at: '2026-03-09T00:01:00.000Z', payload: { kind: 'verify_fail' } });
  log.appendEvent({ run_id: 'run_0001', type: 'loop', started_at: '2026-03-09T00:02:00.000Z', payload: { kind: 'verify_fail' } });
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs[0]?.fix_loops).toEqual({ count: 2, cap: 2 });
});

test('duration leaves out time spent stopped', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, {
    runId: 'run_0001',
    ticket: 'FE-123',
    status: 'needs_human',
    startedAt: '2026-06-01T10:00:00.000Z',
    endedAt: '2026-06-01T11:06:52.000Z',
  });
  log.appendEvent({
    run_id: 'run_0001',
    type: 'run_status',
    started_at: '2026-06-01T10:20:00.000Z',
    payload: { from: 'building', to: 'timeout' },
  });
  log.appendEvent({
    run_id: 'run_0001',
    type: 'run_status',
    started_at: '2026-06-01T10:57:00.000Z',
    payload: { from: 'timeout', to: 'building' },
  });
  log.appendEvent({
    run_id: 'run_0001',
    type: 'run_status',
    started_at: '2026-06-01T11:06:52.000Z',
    payload: { from: 'building', to: 'needs_human' },
  });
  log.close();

  const { body } = await view(sb, '2026-06-01T12:00:00.000Z');
  expect(body.runs[0]?.duration).toBe('29m 52s');
});

test('a resumed run in a phase grows from the server clock', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, {
    runId: 'run_0001',
    ticket: 'FE-123',
    status: 'building',
    startedAt: '2026-06-01T10:00:00.000Z',
    endedAt: '2026-06-01T10:20:00.000Z',
  });
  log.appendEvent({
    run_id: 'run_0001',
    type: 'run_status',
    started_at: '2026-06-01T10:20:00.000Z',
    payload: { from: 'building', to: 'timeout' },
  });
  log.appendEvent({
    run_id: 'run_0001',
    type: 'run_status',
    started_at: '2026-06-01T10:57:00.000Z',
    payload: { from: 'timeout', to: 'building' },
  });
  const live = aliveProcess(log, 'run_0001', '2026-06-01T10:57:00.000Z');
  log.close();

  const { body } = await view(sb, '2026-06-01T11:00:00.000Z', live);
  expect(body.runs[0]?.duration).toBe('23m 0s');

  // The process is gone, so the time stops at the last event.
  const stale = await view(sb, '2026-06-01T11:00:00.000Z');
  expect(stale.body.runs[0]).toMatchObject({ stale: true, duration: '20m 0s' });
});

test('a review loop is not counted', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run_0001', ticket: 'FE-123', status: 'needs_human', startedAt: CLOCK });
  log.appendEvent({ run_id: 'run_0001', type: 'loop', started_at: '2026-03-09T00:01:00.000Z', payload: { kind: 'review' } });
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs[0]?.fix_loops).toEqual({ count: 0, cap: 2 });
});

test('a global caps.A.fix_loops of 4 overrides the default cap', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-cap', ticket: 'FE-511', status: 'passed', startedAt: CLOCK });
  log.close();
  writeFileSync(join(sb.home, 'config.yaml'), 'caps:\n  A:\n    fix_loops: 4\n');

  const { body } = await view(sb, CLOCK);
  expect(body.runs[0]?.fix_loops).toEqual({ count: 0, cap: 4 });
});

test('the latest draft_pr is the pr object, and a run with none is null', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-pr', ticket: 'FE-601', status: 'passed', startedAt: CLOCK });
  log.appendEvent({
    run_id: 'run-pr',
    type: 'draft_pr',
    started_at: '2026-03-09T00:01:00.000Z',
    payload: { number: 214, url: 'https://example.invalid/pull/214' },
  });
  addRun(log, { runId: 'run-none', ticket: 'FE-602', status: 'passed', startedAt: CLOCK });
  addRun(log, { runId: 'run-number', ticket: 'FE-603', status: 'passed', startedAt: CLOCK });
  log.appendEvent({
    run_id: 'run-number',
    type: 'draft_pr',
    started_at: '2026-03-09T00:01:00.000Z',
    payload: { number: 7 },
  });
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs.find((run) => run.run_id === 'run-pr')?.pr).toEqual({
    number: 214,
    url: 'https://example.invalid/pull/214',
  });
  expect(body.runs.find((run) => run.run_id === 'run-none')?.pr).toBeNull();
  expect(body.runs.find((run) => run.run_id === 'run-number')?.pr).toEqual({ number: 7 });
});

test("attempt is the current step's latest attempt, and stale follows the process table", async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-step', ticket: 'FE-701', status: 'building', startedAt: CLOCK });
  log.upsertStep({ run_id: 'run-step', step: 'implement', attempt: 2, status: 'running' });
  addRun(log, { runId: 'run-stale', ticket: 'FE-702', status: 'building', startedAt: CLOCK });
  log.appendProcess({
    run_id: 'run-stale',
    step: 'implement',
    pid: 4242,
    command: 'agent --example-flag run-stale',
    started_at: CLOCK,
    start_time: 'start of 4242',
  });
  log.close();

  const reader = track(openEventLogReadOnly({ env: sb.env }));
  const recycled = createFakeProcessTable();
  recycled.plantRecycledPid(4242, 'sleep 100');
  const staleBody = await readListView({
    reader,
    env: sb.env,
    nowMs: Date.parse(CLOCK),
    nowIso: CLOCK,
    processTable: recycled,
  });
  const stepRun = staleBody.runs.find((run) => run.run_id === 'run-step');
  const staleRun = staleBody.runs.find((run) => run.run_id === 'run-stale');
  expect(stepRun?.step).toBe('implement');
  expect(stepRun?.attempt).toBe(2);
  expect(staleRun?.stale).toBe(true);
  expect(staleRun?.status).toBe('building');
  expect(reader.query('SELECT status FROM runs WHERE run_id = ?', 'run-stale')[0]?.status).toBe('building');

  const live = createFakeProcessTable();
  live.record({ pid: 4242, command: 'agent --example-flag run-stale', startedAt: 0, startTime: 'start of 4242' });
  const liveBody = await readListView({
    reader,
    env: sb.env,
    nowMs: Date.parse(CLOCK),
    nowIso: CLOCK,
    processTable: live,
  });
  const liveRun = liveBody.runs.find((run) => run.run_id === 'run-stale');
  expect(liveRun?.stale).toBe(false);
  expect(liveRun?.status).toBe('building');
});

test('reason is the reason of a route the router did not accept', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-refused', ticket: 'FE-801', status: 'refused', startedAt: CLOCK });
  addRun(log, { runId: 'run-building', ticket: 'FE-802', status: 'building', startedAt: CLOCK });
  addRun(log, { runId: 'run-waiting', ticket: 'FE-803', status: 'awaiting_approval', startedAt: CLOCK });
  const route = (run_id: string, payload: Record<string, unknown>) =>
    log.appendEvent({ run_id, type: 'route', started_at: '2026-03-09T00:01:00.000Z', payload: { ...ROUTE, ...payload } });
  route('run-refused', { decision: 'refused', reason: 'Tier T2 is refused.' });
  route('run-building', { decision: 'accept', reason: 'Flow A at T1.' });
  route('run-waiting', { decision: 'accept', reason: 'Flow A at T1.', next: 'factory approve FE-803' });
  log.close();

  const { body } = await view(sb, CLOCK);
  const runOf = (id: string) => body.runs.find((run) => run.run_id === id);
  expect(runOf('run-refused')?.reason).toBe('Tier T2 is refused.');
  expect(runOf('run-building')?.reason).toBeNull();
  expect(runOf('run-waiting')).toMatchObject({ reason: null, next: 'factory approve FE-803' });
});

test('budget cap and spent come from the run column and the matching run_stop', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-budget', ticket: 'FE-901', status: 'budget', startedAt: CLOCK, capUsd: 6 });
  log.appendEvent({
    run_id: 'run-budget',
    type: 'run_stop',
    status: 'budget',
    started_at: '2026-03-09T00:02:00.000Z',
    payload: { next: 'factory resume', spentUsd: 6 },
  });
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs[0]?.cap_usd_effective).toBe(6);
  expect(body.runs[0]?.spent_usd).toBe(6);
});

test('the existing active, week, cost and next literals stay', async () => {
  const nowIso = '2026-03-10T00:00:00.000Z';
  const sb = home();
  const { log } = openLog(sb, nowIso);
  log.insertRun(runInput({
    run_id: 'run-103',
    ticket: 'FE-103',
    repo: 'example-frontend',
    flow: 'E',
    status: 'passed',
    started_at: '2026-03-08T00:00:00.000Z',
    ended_at: '2026-03-08T01:00:00.000Z',
  }));
  log.appendEvent({
    run_id: 'run-103',
    type: 'usage',
    started_at: '2026-03-08T00:00:00.000Z',
    cost_usd: 1,
    usage_source: 'reported',
    input_tokens: 1000,
    output_tokens: 50,
  });
  log.insertRun(runInput({
    run_id: 'run-101',
    ticket: 'FE-101',
    repo: 'example-frontend',
    flow: 'A',
    status: 'building',
    started_at: '2026-03-07T00:00:00.000Z',
  }));
  log.appendEvent({
    run_id: 'run-101',
    type: 'usage',
    started_at: '2026-03-07T00:00:00.000Z',
    cost_usd: 0.25,
    usage_source: 'estimated',
  });
  log.upsertStep({ run_id: 'run-101', step: 'implement', attempt: 1, status: 'running' });
  log.insertRun(runInput({
    run_id: 'run-102',
    ticket: 'FE-102',
    repo: 'example-frontend',
    flow: 'H',
    status: 'killed',
    started_at: '2026-03-02T00:00:00.000Z',
    ended_at: '2026-03-02T00:00:30.000Z',
  }));
  log.appendEvent({
    run_id: 'run-102',
    type: 'usage',
    started_at: '2026-03-02T00:00:00.000Z',
    cost_usd: 5,
    usage_source: 'reported',
  });
  log.close();

  const { body } = await view(sb, nowIso);
  const byTicket = (ticket: string) => body.runs.find((run) => run.ticket === ticket);
  expect(body.active).toEqual({ count: 1, status: 'building', step: 'implement', ticket: 'FE-101' });
  expect(body.week).toEqual({ count: 2, cost: '$1.25 reported + est.' });
  expect(byTicket('FE-103')?.cost).toBe('$1.00 reported');
  expect(byTicket('FE-103')?.next).toBeNull();
  expect(byTicket('FE-101')?.cost).toBe('$0.25 est.');
  expect(byTicket('FE-101')?.next).toBeNull();
  expect(byTicket('FE-102')?.cost).toBe('$5.00 reported');
  expect(byTicket('FE-102')?.next).toBeNull();
});

test('a failed plan step stays failed after a later usage and an ok write_scope', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-plan-failed', ticket: 'FE-123', status: 'needs_human', startedAt: CLOCK });
  log.upsertStep({
    run_id: 'run-plan-failed',
    step: 'plan',
    attempt: 1,
    role: 'planner',
    status: 'failed',
    exit_reason: 'exit_nonzero',
    started_at: '2026-03-09T00:01:00.000Z',
  });
  log.appendEvent({
    run_id: 'run-plan-failed',
    type: 'write_scope',
    role: 'planner',
    status: 'ok',
    step: 'plan',
    attempt: 1,
    started_at: '2026-03-09T00:01:01.000Z',
    payload: { changes: [], restored: [] },
  });
  log.appendEvent({
    run_id: 'run-plan-failed',
    type: 'usage',
    role: 'planner',
    step: 'plan',
    attempt: 1,
    started_at: '2026-03-09T00:02:00.000Z',
  });
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs.find((run) => run.run_id === 'run-plan-failed')?.lanes.planner).toBe('failed');
});

test('a done plan step stays done after a later usage event', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-plan-done', ticket: 'FE-123', status: 'awaiting_approval', startedAt: CLOCK });
  log.upsertStep({
    run_id: 'run-plan-done',
    step: 'plan',
    attempt: 1,
    role: 'planner',
    status: 'done',
    started_at: '2026-03-09T00:01:00.000Z',
  });
  log.appendEvent({
    run_id: 'run-plan-done',
    type: 'usage',
    role: 'planner',
    started_at: '2026-03-09T00:02:00.000Z',
  });
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs.find((run) => run.run_id === 'run-plan-done')?.lanes.planner).toBe('done');
});

test('a running plan step stays running', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-plan-running', ticket: 'FE-123', status: 'planning', startedAt: CLOCK });
  log.upsertStep({
    run_id: 'run-plan-running',
    step: 'plan',
    attempt: 1,
    role: 'planner',
    status: 'running',
    started_at: '2026-03-09T00:01:00.000Z',
  });
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs.find((run) => run.run_id === 'run-plan-running')?.lanes.planner).toBe('running');
});

test('a timed-out build step stays failed after a later usage event', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-build-timeout', ticket: 'FE-123', status: 'timeout', startedAt: CLOCK });
  log.upsertStep({
    run_id: 'run-build-timeout',
    step: 'build',
    attempt: 1,
    role: 'builder',
    status: 'failed',
    exit_reason: 'timeout',
    started_at: '2026-03-09T00:01:00.000Z',
  });
  log.appendEvent({
    run_id: 'run-build-timeout',
    type: 'usage',
    role: 'builder',
    started_at: '2026-03-09T00:02:00.000Z',
  });
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs.find((run) => run.run_id === 'run-build-timeout')?.lanes.builder).toBe('failed');
});

test('a write_scope breach after a failed build does not mark the builder lane done', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-build-breach', ticket: 'FE-123', status: 'breach', startedAt: CLOCK });
  log.upsertStep({
    run_id: 'run-build-breach',
    step: 'build',
    attempt: 1,
    role: 'builder',
    status: 'failed',
    exit_reason: 'breach',
    started_at: '2026-03-09T00:01:00.000Z',
  });
  log.appendEvent({
    run_id: 'run-build-breach',
    type: 'write_scope',
    role: 'builder',
    status: 'breach',
    step: 'build',
    attempt: 1,
    started_at: '2026-03-09T00:01:01.000Z',
    payload: { changes: [{ path: 'src/App.tsx', kind: 'modified' }], restored: [] },
  });
  log.close();

  const { body } = await view(sb, CLOCK);
  expect(body.runs.find((run) => run.run_id === 'run-build-breach')?.lanes.builder).toBe('failed');
});

test('a planning run with a multi-line prompt is not stale while that pid is alive', async () => {
  const command = 'cursor-agent --print line one\nline two of the prompt';
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-live', ticket: 'FE-123', status: 'planning', startedAt: CLOCK });
  log.appendProcess({ run_id: 'run-live', step: 'plan', pid: 4242, command, started_at: CLOCK, start_time: 'start of 4242' });
  log.close();
  const table = createFakeProcessTable();
  table.record({ pid: 4242, command, startedAt: 0, startTime: 'start of 4242' });

  const { body } = await view(sb, CLOCK, table);

  expect(body.runs.find((run) => run.run_id === 'run-live')?.stale).toBe(false);
});

test('list and factory status name the next step of the latest stop with the run status', async () => {
  const sb = home();
  const { deps, log } = openLog(sb);
  addRun(log, { runId: 'run-stop', ticket: 'FE-911', status: 'needs_human', startedAt: CLOCK });
  for (const [status, next] of [['needs_human', 'the first'], ['needs_human', 'the second'], ['timeout', 'another']] as const) {
    log.appendEvent({ run_id: 'run-stop', type: 'run_stop', status, started_at: CLOCK, payload: { next } });
  }
  log.close();

  const { body } = await view(sb, CLOCK);
  const reader = track(openEventLogReadOnly({ env: sb.env }));
  const rows = await listRuns({ reader, deps, processTable: createFakeProcessTable(), ticket: 'FE-911' });

  expect(body.runs[0]?.next).toBe('the second');
  expect(rows[0]?.next).toBe('the second');
});

test('a damaged stop or draft PR event leaves that field null', async () => {
  const sb = home();
  const { log } = openLog(sb);
  addRun(log, { runId: 'run-bad', ticket: 'FE-912', status: 'budget', startedAt: CLOCK });
  log.close();
  const insert = openRaw(sb.dbPath).prepare(
    "INSERT INTO events (run_id, type, status, started_at, payload_json) VALUES ('run-bad', ?, 'budget', ?, '{')",
  );
  insert.run('run_stop', CLOCK);
  insert.run('draft_pr', CLOCK);

  const { body } = await view(sb, CLOCK);

  expect(body.runs[0]).toMatchObject({ next: null, spent_usd: null, pr: null });
});

test('the list makes the same number of queries for one run as for three', async () => {
  const sb = home();
  const { log } = openLog(sb);
  const queries = async (): Promise<number> => {
    const reader = track(openEventLogReadOnly({ env: sb.env }));
    const query = vi.spyOn(reader, 'query');
    await readListView({ reader, env: sb.env, nowMs: Date.parse(CLOCK), nowIso: CLOCK, processTable: createFakeProcessTable() });
    return query.mock.calls.length;
  };
  addRun(log, { runId: 'run-1', ticket: 'FE-913', status: 'needs_human', startedAt: CLOCK });
  const one = await queries();
  addRun(log, { runId: 'run-2', ticket: 'FE-914', status: 'needs_human', startedAt: CLOCK });
  addRun(log, { runId: 'run-3', ticket: 'FE-915', status: 'passed', startedAt: CLOCK });

  expect(await queries()).toBe(one);
  log.close();
});
