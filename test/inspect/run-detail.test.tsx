// @vitest-environment jsdom
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect';
import { createRunFolder } from '../../src/run-folder/create';
import { runFolderPath } from '../../src/run-folder/path';
import { approvalHash } from '../../src/run-folder/progress';
import { openEventLog, type EventLog } from '../../src/event-log/open';
import type { RunInput } from '../../src/event-log/schema';
import { createFakeProcessTable, type FakeProcessTable } from '../../src/ports/process-table';
import { click } from '../support/click';
import { runCapture } from '../support/cli-harness';
import { eventLogSandbox, openRaw, runInput, track, type EventLogSandbox } from '../support/event-log';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps';
import { aliveProcess, cleanupStatusTest, pointEnvAt } from '../support/status';
import { see, text } from '../support/text';
import * as format from '../../ui/format';
import { routes } from '../../ui/routes';

const DASH = '\u2013';
const GATE = { command: 'npm test', exit_code: 0, timed_out: false, log_path: 'evidence/gates/test-1.log' };
const ROUTE = {
  flow: 'A',
  tier: 'T1',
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

beforeEach(() => {
  vi.spyOn(format, 'viewerZone').mockReturnValue('UTC');
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
  await Promise.all(openInspectServers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  cleanupStatusTest();
});

function home(): EventLogSandbox {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  return sb;
}

function openLog(sb: EventLogSandbox): EventLog {
  return track(openEventLog({ env: sb.env, deps: createFakeDeps({ start: Date.parse('2026-12-01T00:00:00.000Z') }) }));
}

function listenInfo(server: Server): AddressInfo {
  const info = server.address();
  if (info === null || typeof info === 'string') throw new Error('server has no address');
  return info;
}

async function start(processTable: FakeProcessTable, deps?: FakeDeps): Promise<number> {
  const run = await runCapture(['inspect'], {
    commands: { inspect: createInspectCommand(deps === undefined ? { processTable } : { processTable, deps }) },
  });
  expect(run.exitCode, run.stderr).toBe(0);
  const server = openInspectServers[0];
  if (!server) throw new Error('inspect did not listen');
  return listenInfo(server).port;
}

function httpGet(port: number, path: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method: 'GET', path }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown));
    });
    req.on('error', reject);
    req.end();
  });
}

function stubServer(port: number): void {
  vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://127.0.0.1');
    return httpGet(port, `${url.pathname}${url.search}`).then((body) => ({ ok: true, json: () => Promise.resolve(body) }));
  });
}

async function show(path: string, port: number): Promise<void> {
  window.history.pushState({}, '', path);
  stubServer(port);
  render(<RouterProvider router={createBrowserRouter(routes)} />);
}

function insertRun(log: EventLog, fields: Partial<RunInput> & { run_id: string; ticket: string }): void {
  log.insertRun(runInput({
    flow: 'A',
    status: 'passed',
    repo: 'example-frontend',
    started_at: '2026-12-01T00:00:00.000Z',
    ended_at: '2026-12-01T00:18:40.000Z',
    ...fields,
  }));
}

test('header cost and the sigma row are both $1.00 reported', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-cost', ticket: 'FE-201' });
  log.upsertStep({ run_id: 'run-cost', step: 'plan', attempt: 1, role: 'planner', status: 'done', started_at: '2026-12-01T00:00:10.000Z', ended_at: '2026-12-01T00:02:20.000Z' });
  log.appendEvent({ run_id: 'run-cost', type: 'usage', step: 'plan', attempt: 1, started_at: '2026-12-01T00:02:20.000Z', cost_usd: 0.4, usage_source: 'reported' });
  log.upsertStep({ run_id: 'run-cost', step: 'build', attempt: 1, role: 'builder', status: 'done', started_at: '2026-12-01T00:07:55.000Z', ended_at: '2026-12-01T00:12:40.000Z' });
  log.appendEvent({ run_id: 'run-cost', type: 'usage', step: 'build', attempt: 1, started_at: '2026-12-01T00:12:40.000Z', cost_usd: 0.6, usage_source: 'reported' });
  log.close();
  const port = await start(createFakeProcessTable());
  const body = await httpGet(port, '/api/runs/run-cost') as { run: { totals: { cost: string }; steps: { usage: { cost: string } }[] } };
  expect(body.run.totals.cost).toBe('$1.00 reported');
  expect(body.run.steps.map((step) => step.usage.cost)).toEqual(['$0.40 reported', '$0.60 reported']);
  await show('/runs/run-cost', port);
  expect(await see('run-detail.header.cost')).toBe('$1.00');
  expect(await see('run-detail.header.cost-label')).toBe('reported');
  expect(await see('run-detail.steps.total.cost')).toBe('$1.00 reported');
});

test('fix loops text is 1 / 2', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-loops', ticket: 'FE-202' });
  log.appendEvent({ run_id: 'run-loops', type: 'loop', started_at: '2026-12-01T00:02:00.000Z', payload: { kind: 'fix' } });
  log.appendEvent({ run_id: 'run-loops', type: 'loop', started_at: '2026-12-01T00:03:00.000Z', payload: { kind: 'revision' } });
  log.close();
  const port = await start(createFakeProcessTable());
  const body = await httpGet(port, '/api/runs/run-loops') as { run: { fix_loops: { count: number; cap: number } } };
  expect(body.run.fix_loops).toEqual({ count: 1, cap: 2 });
  await show('/runs/run-loops', port);
  expect(await see('run-detail.header.fix-loops')).toBe('1 / 2');
});

const PLAN = '# Plan\n\nExample plan.\n';

function writePlan(sb: EventLogSandbox, ticket: string, runId: string): string {
  const folder = join(runFolderPath(sb.env, 'example-frontend', ticket), 'runs', runId);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'plan.md'), PLAN);
  return approvalHash(PLAN);
}

test('awaiting approval shows plan hash abc123 and not an approved line when the hash does not match', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-wait', ticket: 'FE-205', status: 'awaiting_approval', ended_at: undefined });
  log.appendEvent({
    run_id: 'run-wait',
    type: 'run_status',
    started_at: '2026-12-01T00:01:00.000Z',
    status: 'awaiting_approval',
    payload: { from: 'planning', to: 'awaiting_approval' },
  });
  log.appendApproval({ run_id: 'run-wait', plan_hash: 'abc123', approver: 'operator', client: 'cli', approved_at: '2026-12-01T00:05:12.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  const events = await httpGet(port, '/api/runs/run-wait/events') as { events: { type: string }[] };
  expect(events.events.map((event) => event.type)).not.toContain('approval');
  await show('/runs/run-wait', port);
  expect(await see('run-detail.header.plan-hash')).toBe('abc123');
  expect(screen.queryByTestId('run-detail.header.approved')).toBeNull();
  expect(await see('run-detail.timeline.band')).toBe('awaiting approval');
});

test('a matching approval shows approved and the next command factory run FE-123', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-approved', ticket: 'FE-123', status: 'awaiting_approval', ended_at: undefined });
  log.appendEvent({
    run_id: 'run-approved',
    type: 'run_status',
    started_at: '2026-12-01T00:01:00.000Z',
    status: 'awaiting_approval',
    payload: { from: 'planning', to: 'awaiting_approval' },
  });
  log.appendApproval({
    run_id: 'run-approved',
    plan_hash: writePlan(sb, 'FE-123', 'run-approved'),
    approver: 'operator',
    client: 'cli',
    approved_at: '2026-12-01T00:05:12.000Z',
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-approved', port);
  expect(await see('run-detail.header.approved')).toBe('approved');
  expect(text('run-detail.next.run-approved.command.1')).toBe('factory run FE-123');
  expect(await see('run-detail.timeline.band')).toBe('awaiting approval 4m 12s');
});

test('a run that went on after the approval names no next command', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-done', ticket: 'FE-123', status: 'passed' });
  log.appendApproval({ run_id: 'run-done', plan_hash: writePlan(sb, 'FE-123', 'run-done'), approver: 'operator', client: 'cli', approved_at: '2026-12-01T00:05:12.000Z' });
  log.close();
  await show('/runs/run-done', await start(createFakeProcessTable()));
  expect(await see('run-detail.header.approved')).toBe('approved');
});

test('a passed run with plan hash abc123 does not show it', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-passed', ticket: 'FE-205b' });
  log.appendApproval({ run_id: 'run-passed', plan_hash: 'abc123', approver: 'operator', client: 'cli', approved_at: '2026-12-01T00:05:12.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-passed', port);
  await screen.findByTestId('run-detail.header.title');
  expect(screen.queryByTestId('run-detail.header.plan-hash')).toBeNull();
  expect(screen.queryByText('abc123')).toBeNull();
});

test('steps table has plan and build and says 2 steps', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-rows', ticket: 'FE-206' });
  log.upsertStep({ run_id: 'run-rows', step: 'plan', role: 'planner', status: 'done', started_at: '2026-12-01T00:00:10.000Z', ended_at: '2026-12-01T00:01:00.000Z' });
  log.upsertStep({ run_id: 'run-rows', step: 'build', role: 'builder', status: 'done', started_at: '2026-12-01T00:02:00.000Z', ended_at: '2026-12-01T00:03:00.000Z' });
  log.appendEvent({ run_id: 'run-rows', type: 'gate', started_at: '2026-12-01T00:04:00.000Z', payload: GATE });
  log.appendEvent({ run_id: 'run-rows', type: 'route', started_at: '2026-12-01T00:00:01.000Z', payload: ROUTE });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-rows', port);
  expect(await see('run-detail.steps.plan-1.label')).toBe('plan');
  expect(await see('run-detail.steps.plan-1.role')).toBe('planner');
  expect(await see('run-detail.steps.build-1.label')).toBe('build');
  expect(await see('run-detail.steps.build-1.role')).toBe('builder');
  expect(screen.queryByTestId('run-detail.steps.gate-1.label')).toBeNull();
  expect(screen.queryByTestId('run-detail.steps.route-1.label')).toBeNull();
  expect(await see('run-detail.header.steps')).toBe('2 steps');
  expect(await see('run-detail.steps.total.label')).toBe('2 steps');
});

test('build row shows the model and the derived purpose unless one is stored', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-model', ticket: 'FE-207' });
  log.upsertStep({
    run_id: 'run-model',
    step: 'build',
    role: 'builder',
    model: 'gpt-5.3-codex-high',
    status: 'done',
    started_at: '2026-12-01T00:01:00.000Z',
    ended_at: '2026-12-01T00:02:00.000Z',
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-model', port);
  expect(await see('run-detail.steps.build-1.label')).toBe('build');
  expect(await see('run-detail.steps.build-1.model')).toBe('gpt-5.3-codex-high');
  expect(await see('run-detail.steps.build-1.purpose')).toBe('Implement the plan');
});

test('a stored purpose custom purpose replaces the derived text', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-purpose', ticket: 'FE-207b' });
  log.upsertStep({
    run_id: 'run-purpose',
    step: 'build',
    role: 'builder',
    model: 'gpt-5.3-codex-high',
    purpose: 'custom purpose',
    status: 'done',
    started_at: '2026-12-01T00:01:00.000Z',
    ended_at: '2026-12-01T00:02:00.000Z',
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-purpose', port);
  expect(await see('run-detail.steps.build-1.purpose')).toBe('custom purpose');
});

test('duration is 18m 40s with a 4m 12s approval wait', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-clock', ticket: 'FE-208' });
  log.appendEvent({
    run_id: 'run-clock',
    type: 'run_status',
    started_at: '2026-12-01T00:01:00.000Z',
    status: 'awaiting_approval',
    payload: { from: 'planning', to: 'awaiting_approval' },
  });
  log.appendApproval({ run_id: 'run-clock', plan_hash: writePlan(sb, 'FE-208', 'run-clock'), approver: 'operator', client: 'cli', approved_at: '2026-12-01T00:05:12.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-clock', port);
  expect(await see('run-detail.header.duration')).toBe('18m 40s');
  expect(await see('run-detail.header.approval-wait')).toBe('incl. 4m 12s approval wait');
  expect(await see('run-detail.steps.total.duration')).toBe('18m 40s');
});

test('header tokens are 15 in and 6 out', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-tokens', ticket: 'FE-209' });
  log.appendEvent({
    run_id: 'run-tokens',
    type: 'usage',
    step: 'plan',
    attempt: 1,
    started_at: '2026-12-01T00:01:00.000Z',
    input_tokens: 10,
    output_tokens: 4,
    cache_read_tokens: 3,
    cost_usd: 0.1,
    usage_source: 'reported',
  });
  log.upsertStep({ run_id: 'run-tokens', step: 'plan', status: 'done', started_at: '2026-12-01T00:01:00.000Z', ended_at: '2026-12-01T00:02:00.000Z' });
  log.appendEvent({
    run_id: 'run-tokens',
    type: 'usage',
    step: 'build',
    attempt: 1,
    started_at: '2026-12-01T00:03:00.000Z',
    input_tokens: 5,
    output_tokens: 2,
    reasoning_tokens: 1,
    cost_usd: 0.1,
    usage_source: 'reported',
  });
  log.upsertStep({ run_id: 'run-tokens', step: 'build', status: 'done', started_at: '2026-12-01T00:03:00.000Z', ended_at: '2026-12-01T00:04:00.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-tokens', port);
  expect(await see('run-detail.header.tokens-in')).toBe('15');
  expect(await see('run-detail.header.cache-read')).toBe('cache read 3');
  expect(await see('run-detail.header.tokens-out')).toBe('6');
  expect(await see('run-detail.header.reasoning')).toBe('reasoning 1');
  expect(await see('run-detail.steps.total.tokens')).toBe('15 / 6');
});

test('a malformed step row is left out and named in the gaps', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-bad-step', ticket: 'FE-211' });
  log.upsertStep({ run_id: 'run-bad-step', step: 'plan', status: 'done', started_at: '2026-12-01T00:01:00.000Z', ended_at: '2026-12-01T00:02:00.000Z' });
  log.close();
  openRaw(sb.dbPath).exec(`
    PRAGMA ignore_check_constraints = ON;
    INSERT INTO steps (run_id, step, attempt, status) VALUES
      ('run-bad-step', '', 1, 'done'),
      ('run-bad-step', 'build', 'x', 'done'),
      ('run-bad-step', 'review-1', 1, '');
  `);
  const port = await start(createFakeProcessTable());
  const body = await httpGet(port, '/api/runs/run-bad-step') as { run: { gaps: string[]; steps: { step: string }[] } };
  expect(body.run.steps.map((row) => row.step)).toEqual(['plan']);
  expect(body.run.gaps).toEqual(expect.arrayContaining(['steps.unknown.step', 'steps.build.attempt', 'steps.review-1.status']));
  await show('/runs/run-bad-step', port);
  expect(await see('run-detail.steps.plan-1.label')).toBe('plan');
  expect(text('run-detail.gap.steps.build.attempt')).toBe('steps.build.attempt');
  expect(text('run-detail.steps.total.label')).toBe('1 steps');
  expect(screen.queryByTestId('run-detail.error')).toBeNull();
});

test('a stepless usage event is a named gap and a gate event is not', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-gap', ticket: 'FE-210' });
  const usage = log.appendEvent({ run_id: 'run-gap', type: 'usage', started_at: '2026-12-01T00:01:00.000Z', cost_usd: 0.25, usage_source: 'reported' });
  const gate = log.appendEvent({ run_id: 'run-gap', type: 'gate', started_at: '2026-12-01T00:02:00.000Z', payload: GATE });
  log.close();
  const port = await start(createFakeProcessTable());
  const body = await httpGet(port, '/api/runs/run-gap') as { run: { gaps: string[]; totals: { cost: string } } };
  expect(body.run.gaps).toContain(`events.${usage.id}.step`);
  expect(body.run.gaps).not.toContain(`events.${gate.id}.step`);
  expect(body.run.totals.cost).toBe('$0.25 reported');
  await show('/runs/run-gap', port);
  expect(await see('run-detail.header.cost')).toBe('$0.25');
  expect(await see('run-detail.header.cost-label')).toBe('reported');
  expect(await see('run-detail.steps.total.cost')).toBe('$0.25 reported');
});

test('context cell is a dash or the raw pair', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-ctx', ticket: 'FE-211' });
  log.upsertStep({ run_id: 'run-ctx', step: 'plan', status: 'done', started_at: '2026-12-01T00:01:00.000Z', ended_at: '2026-12-01T00:02:00.000Z' });
  log.appendEvent({ run_id: 'run-ctx', type: 'usage', step: 'plan', attempt: 1, started_at: '2026-12-01T00:01:00.000Z', cost_usd: 0.1, usage_source: 'reported' });
  log.upsertStep({ run_id: 'run-ctx', step: 'build', status: 'done', started_at: '2026-12-01T00:03:00.000Z', ended_at: '2026-12-01T00:04:00.000Z' });
  log.appendEvent({
    run_id: 'run-ctx',
    type: 'usage',
    step: 'build',
    attempt: 1,
    started_at: '2026-12-01T00:03:00.000Z',
    cost_usd: 0.1,
    usage_source: 'reported',
    context_used: 50000,
    context_window: 200000,
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-ctx', port);
  expect(await see('run-detail.steps.plan-1.context')).toBe(DASH);
  expect(await see('run-detail.steps.build-1.context')).toBe('50000 / 200000');
  expect(screen.queryByRole('progressbar')).toBeNull();
});

test('header shows base commit, config hash and draft PR 212', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-meta', ticket: 'FE-212', base_commit: '4e1c9a2', config_hash: 'sha256:7be0' });
  log.appendEvent({ run_id: 'run-meta', type: 'draft_pr', started_at: '2026-12-01T00:10:00.000Z', payload: { number: 212 } });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-meta', port);
  expect(await see('run-detail.header.base')).toBe('4e1c9a2');
  expect(await see('run-detail.header.config')).toBe('sha256:7be0');
  expect(await see('run-detail.header.pr')).toBe('PR #212');
  expect(screen.getByTestId('run-detail.header.pr').tagName).not.toBe('A');
});

test('each run id opens that run', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-a', ticket: 'FE-123', repo: 'repo-a', started_at: '2026-12-01T00:00:00.000Z', ended_at: '2026-12-01T00:01:00.000Z' });
  log.appendEvent({ run_id: 'run-a', type: 'run_status', started_at: '2026-12-01T00:01:00.000Z', status: 'passed', payload: { from: 'building', to: 'passed' } });
  insertRun(log, { run_id: 'run-b', ticket: 'FE-123', repo: 'repo-b', started_at: '2026-12-02T00:00:00.000Z', ended_at: '2026-12-02T00:01:00.000Z' });
  log.appendEvent({ run_id: 'run-b', type: 'run_status', started_at: '2026-12-02T00:01:00.000Z', status: 'passed', payload: { from: 'building', to: 'passed' } });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-b', port);
  expect(await see('run-detail.header.title')).toBe('FE-123');
  expect(await see('run-detail.header.run')).toBe('run-b');
  cleanup();
  vi.unstubAllGlobals();
  await show('/runs/run-a', port);
  expect(await see('run-detail.header.run')).toBe('run-a');
});

test('an unknown run id says the run was not found', async () => {
  const sb = home();
  const log = openLog(sb);
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/missing', port);
  expect(await see('run-detail.empty')).toBe('run not found');
  click('app.nav.runs');
  expect(window.location.pathname).toBe('/runs');
});

test('the run page has no files tab or write control', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-plain', ticket: 'FE-216' });
  log.upsertStep({ run_id: 'run-plain', step: 'plan', status: 'done', started_at: '2026-12-01T00:01:00.000Z', ended_at: '2026-12-01T00:02:00.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-plain', port);
  expect(await see('run-detail.steps.heading')).toBe('Steps');
  expect(screen.queryByRole('tab', { name: 'Files' })).toBeNull();
  expect(screen.getByTestId('run-detail.tabs.event-log').getAttribute('href')).toBe('/runs/run-plain/events');
  for (const name of ['Approve', 'Kill', 'Stop', 'Save', 'Revise', 'Resume']) {
    expect(screen.queryByRole('button', { name })).toBeNull();
  }
});

test('a run_status does not make totals partial', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-part', ticket: 'FE-301' });
  log.upsertStep({ run_id: 'run-part', step: 'plan', status: 'done', started_at: '2026-12-01T00:01:00.000Z', ended_at: '2026-12-01T00:02:00.000Z' });
  log.appendEvent({ run_id: 'run-part', type: 'usage', step: 'plan', attempt: 1, started_at: '2026-12-01T00:01:00.000Z', cost_usd: 0.4, usage_source: 'reported' });
  log.upsertStep({ run_id: 'run-part', step: 'build', status: 'done', started_at: '2026-12-01T00:03:00.000Z', ended_at: '2026-12-01T00:04:00.000Z' });
  log.appendEvent({ run_id: 'run-part', type: 'usage', step: 'build', attempt: 1, started_at: '2026-12-01T00:03:00.000Z', cost_usd: 0.6, usage_source: 'reported' });
  log.appendEvent({ run_id: 'run-part', type: 'run_status', started_at: '2026-12-01T00:05:00.000Z', status: 'passed', payload: { from: 'building', to: 'passed' } });
  log.close();
  const port = await start(createFakeProcessTable());
  const body = await httpGet(port, '/api/runs/run-part') as { run: { cost: string; totals: { cost: string } } };
  expect(body.run.totals.cost).toBe('$1.00 reported');
  expect(body.run.cost).toBe('\u2265 $1.00 reported');
  await show('/runs/run-part', port);
  expect(await see('run-detail.header.cost')).toBe('$1.00');
  expect(await see('run-detail.header.cost-label')).toBe('reported');
});

test('mixed reported and estimated cost splits the dollars', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-mix', ticket: 'FE-302' });
  log.upsertStep({ run_id: 'run-mix', step: 'plan', status: 'done', started_at: '2026-12-01T00:01:00.000Z', ended_at: '2026-12-01T00:02:00.000Z' });
  log.appendEvent({ run_id: 'run-mix', type: 'usage', step: 'plan', attempt: 1, started_at: '2026-12-01T00:01:00.000Z', cost_usd: 0.4, usage_source: 'reported' });
  log.upsertStep({ run_id: 'run-mix', step: 'build', status: 'done', started_at: '2026-12-01T00:03:00.000Z', ended_at: '2026-12-01T00:04:00.000Z' });
  log.appendEvent({ run_id: 'run-mix', type: 'usage', step: 'build', attempt: 1, started_at: '2026-12-01T00:03:00.000Z', cost_usd: 0.25, usage_source: 'estimated' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-mix', port);
  expect(await see('run-detail.header.cost')).toBe('$0.65');
  expect(await see('run-detail.header.cost-label')).toBe('reported + est.');
  expect(await see('run-detail.header.cost-detail')).toBe('$0.40 reported + $0.25 est.');
});

test('two costs are added before the total is rounded to cents', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-cents', ticket: 'FE-303' });
  log.upsertStep({ run_id: 'run-cents', step: 'plan', status: 'done', started_at: '2026-12-01T00:01:00.000Z', ended_at: '2026-12-01T00:02:00.000Z' });
  log.appendEvent({ run_id: 'run-cents', type: 'usage', step: 'plan', attempt: 1, started_at: '2026-12-01T00:01:00.000Z', cost_usd: 0.004, usage_source: 'estimated' });
  log.upsertStep({ run_id: 'run-cents', step: 'build', status: 'done', started_at: '2026-12-01T00:03:00.000Z', ended_at: '2026-12-01T00:04:00.000Z' });
  log.appendEvent({ run_id: 'run-cents', type: 'usage', step: 'build', attempt: 1, started_at: '2026-12-01T00:03:00.000Z', cost_usd: 0.004, usage_source: 'estimated' });
  log.close();
  const port = await start(createFakeProcessTable());
  const body = await httpGet(port, '/api/runs/run-cents') as { run: { steps: { usage: { cost: string } }[] } };
  expect(body.run.steps.map((step) => step.usage.cost)).toEqual(['$0.00 est.', '$0.00 est.']);
  await show('/runs/run-cents', port);
  expect(await see('run-detail.header.cost')).toBe('$0.01');
});

test('no priced usage is a dash', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-none', ticket: 'FE-303' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-none', port);
  expect(await see('run-detail.header.cost')).toBe(DASH);
  expect(screen.queryByTestId('run-detail.header.cost-label')).toBeNull();
  expect(await see('run-detail.header.cost')).not.toBe('$0.00');
});

test('a stored reported zero stays $0.00 reported', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-zero', ticket: 'FE-304' });
  log.appendEvent({ run_id: 'run-zero', type: 'usage', started_at: '2026-12-01T00:01:00.000Z', cost_usd: 0, usage_source: 'reported' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-zero', port);
  expect(await see('run-detail.header.cost')).toBe('$0.00');
  expect(await see('run-detail.header.cost-label')).toBe('reported');
  expect(await see('run-detail.steps.total.cost')).toBe('$0.00 reported');
});

test('a run with no approvals row has no wait subtitle', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-nowait', ticket: 'FE-305', started_at: '2026-12-01T00:00:00.000Z', ended_at: '2026-12-01T00:01:00.000Z' });
  log.appendEvent({
    run_id: 'run-nowait',
    type: 'run_status',
    started_at: '2026-12-01T00:00:30.000Z',
    status: 'awaiting_approval',
    payload: { from: 'planning', to: 'awaiting_approval' },
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-nowait', port);
  expect(await see('run-detail.header.duration')).toBe('1m 0s');
  expect(screen.queryByTestId('run-detail.header.approval-wait')).toBeNull();
});

test('an open phase uses the injected clock', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-open', ticket: 'FE-306', status: 'building', started_at: '2026-12-01T00:00:00.000Z', ended_at: undefined });
  const live = aliveProcess(log, 'run-open', '2026-12-01T00:00:00.000Z');
  log.close();
  const port = await start(live, createFakeDeps({ start: Date.parse('2026-12-01T00:03:00.000Z') }));
  await show('/runs/run-open', port);
  expect(await see('run-detail.header.duration')).toBe('3m 0s');
  expect(screen.queryByTestId('run-detail.next.run-open')).toBeNull();
});

test('a run whose process is gone says so, and its duration stands still', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-gone', ticket: 'FE-307', status: 'building', started_at: '2026-12-01T00:00:00.000Z', ended_at: undefined });
  log.appendEvent({ run_id: 'run-gone', type: 'gate', started_at: '2026-12-01T00:02:00.000Z', status: 'passed', payload: GATE });
  log.close();
  const port = await start(createFakeProcessTable(), createFakeDeps({ start: Date.parse('2026-12-01T05:00:00.000Z') }));
  await show('/runs/run-gone', port);
  expect(await see('run-detail.next.run-gone.title')).toBe('Process gone \u00b7 status still says building');
  expect(text('run-detail.next.run-gone.command.1')).toBe('factory status FE-307');
  expect(text('run-detail.header.status')).toBe('building');
  expect(text('run-detail.header.duration')).toBe('2m 0s');
});

test('stored purpose wins and the other ids use the derived phrases', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-words', ticket: 'FE-307' });
  const rows: { step: string; purpose?: string; text: string }[] = [
    { step: 'plan', text: 'Write the plan' },
    { step: 'write_tests', text: 'Write the frozen tests' },
    { step: 'fix-1', text: 'Fix gate failure 1' },
    { step: 'verify-fix-2', text: 'Fix verifier failure 2' },
    { step: 'review-1', text: 'Review the diff' },
    { step: 'review-fix-3', text: 'Fix review findings 3' },
    { step: 'other', text: 'other' },
    { step: 'other', purpose: 'stored line', text: 'stored line' },
  ];
  rows.forEach((row, index) => {
    log.upsertStep({
      run_id: 'run-words',
      step: row.purpose === undefined ? row.step : 'kept',
      attempt: row.purpose === undefined ? 1 : index + 1,
      purpose: row.purpose,
      status: 'done',
      started_at: '2026-12-01T00:01:00.000Z',
      ended_at: '2026-12-01T00:02:00.000Z',
    });
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-words', port);
  expect(await see('run-detail.steps.plan-1.purpose')).toBe('Write the plan');
  expect(await see('run-detail.steps.write_tests-1.purpose')).toBe('Write the frozen tests');
  expect(await see('run-detail.steps.fix-1-1.purpose')).toBe('Fix gate failure 1');
  expect(await see('run-detail.steps.verify-fix-2-1.purpose')).toBe('Fix verifier failure 2');
  expect(await see('run-detail.steps.review-1-1.purpose')).toBe('Review the diff');
  expect(await see('run-detail.steps.review-fix-3-1.purpose')).toBe('Fix review findings 3');
  expect(await see('run-detail.steps.other-1.purpose')).toBe('other');
  expect(await see('run-detail.steps.kept-8.purpose')).toBe('stored line');
});

test('the sigma row shows the latest approver and client', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-who', ticket: 'FE-308' });
  log.appendApproval({ run_id: 'run-who', plan_hash: 'aaa', approver: 'earlier', client: 'cli', approved_at: '2026-12-01T00:02:00.000Z' });
  log.appendApproval({ run_id: 'run-who', plan_hash: 'bbb', approver: 'operator', client: 'cli', approved_at: '2026-12-01T00:05:00.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-who', port);
  expect(await see('run-detail.steps.total.approval')).toBe('operator \u00b7 cli');
});

const MARK = '\u00b7';
const ARROW = '\u2192';
const TYPECHECK = { command: 'npm run typecheck', exit_code: 1, timed_out: false, log_path: 'evidence/gates/typecheck-1.log' };

test('a builder step shows its model, step id and derived purpose, and the other lanes are empty', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-bar', ticket: 'FE-401' });
  log.upsertStep({
    run_id: 'run-bar',
    step: 'build',
    role: 'builder',
    model: 'gpt-5.3-codex-high',
    status: 'done',
    started_at: '2026-12-01T00:08:00.000Z',
    ended_at: '2026-12-01T00:12:00.000Z',
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-bar', port);
  expect(await see('run-detail.timeline.bar.build-1.step')).toBe('build');
  expect(await see('run-detail.timeline.bar.build-1.model')).toBe('gpt-5.3-codex-high');
  expect(await see('run-detail.timeline.bar.build-1.purpose')).toBe('Implement the plan');
  expect(await see('run-detail.timeline.bar.build-1.duration')).toBe('4m 0s');
  expect(screen.getByTestId('run-detail.timeline.lane.builder').getAttribute('data-kind')).toBe('agent');
  expect(text('run-detail.timeline.lane.router')).toBe('routercode');
  expect(text('run-detail.timeline.lane.planner')).toBe('planneragent');
  expect(text('run-detail.timeline.lane.gates')).toBe('gatescode');
  expect(text('run-detail.timeline.lane.verifiers')).toBe('verifierscode');
  expect(text('run-detail.timeline.lane.reviewer')).toBe('revieweragent');
});

test('a null context window draws no line, and 50000 of 200000 does', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-fill', ticket: 'FE-402' });
  log.upsertStep({ run_id: 'run-fill', step: 'build', role: 'builder', status: 'done', started_at: '2026-12-01T00:08:00.000Z', ended_at: '2026-12-01T00:12:00.000Z' });
  log.appendEvent({ run_id: 'run-fill', type: 'usage', step: 'build', attempt: 1, started_at: '2026-12-01T00:12:00.000Z', cost_usd: 0.1, usage_source: 'reported' });
  log.upsertStep({ run_id: 'run-fill', step: 'review-1', role: 'reviewer', status: 'done', started_at: '2026-12-01T00:13:00.000Z', ended_at: '2026-12-01T00:14:00.000Z' });
  log.appendEvent({
    run_id: 'run-fill',
    type: 'usage',
    step: 'review-1',
    attempt: 1,
    started_at: '2026-12-01T00:14:00.000Z',
    cost_usd: 0.1,
    usage_source: 'reported',
    context_used: 50000,
    context_window: 200000,
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-fill', port);
  await screen.findByTestId('run-detail.timeline.bar.build-1');
  expect(screen.queryByTestId('run-detail.timeline.bar.build-1.context')).toBeNull();
  expect(screen.queryByTestId('run-detail.timeline.bar.review-1-1.context')).toBeNull();
  expect(await see('run-detail.timeline.bar.review-1-1.tip')).toBe(`review-1 ${MARK} 1m 0sReview the diff50,000 / 200,000 ctx`);
});

test('the explorer has a bar with its model on the reviewer line', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-explore', ticket: 'FE-406' });
  log.upsertStep({ run_id: 'run-explore', step: 'explore-1', role: 'explorer', model: 'model-a', status: 'done', started_at: '2026-12-01T00:01:00.000Z', ended_at: '2026-12-01T00:03:00.000Z' });
  log.close();
  await show('/runs/run-explore', await start(createFakeProcessTable()));

  expect(await see('run-detail.timeline.bar.explore-1-1.model')).toBe('model-a');
});

test('a failed step is the only bar with state failed', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-fail', ticket: 'FE-403' });
  log.upsertStep({ run_id: 'run-fail', step: 'plan', role: 'planner', status: 'done', started_at: '2026-12-01T00:01:00.000Z', ended_at: '2026-12-01T00:02:00.000Z' });
  log.upsertStep({ run_id: 'run-fail', step: 'build', role: 'builder', status: 'failed', started_at: '2026-12-01T00:03:00.000Z', ended_at: '2026-12-01T00:04:00.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-fail', port);
  await screen.findByTestId('run-detail.timeline.bar.build-1');
  expect(screen.getByTestId('run-detail.timeline.bar.build-1').getAttribute('data-state')).toBe('failed');
  expect(screen.getByTestId('run-detail.timeline.bar.plan-1').getAttribute('data-state')).toBe('done');
});

test('gate, route and verifier events are point markers on their lanes', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-marks', ticket: 'FE-404' });
  const gate = log.appendEvent({ run_id: 'run-marks', type: 'gate', started_at: '2026-12-01T00:12:00.000Z', status: 'failed', payload: TYPECHECK });
  const route = log.appendEvent({ run_id: 'run-marks', type: 'route', started_at: '2026-12-01T00:00:06.000Z', payload: ROUTE });
  const verifier = log.appendEvent({
    run_id: 'run-marks',
    type: 'verifier',
    started_at: '2026-12-01T00:16:00.000Z',
    payload: { verifier: 'plan_conformance', status: 'pass' },
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-marks', port);
  expect(await see(`run-detail.timeline.marker.${gate.id}.label`)).toBe(`gate npm run typecheck ${MARK} failed`);
  expect(await see(`run-detail.timeline.marker.${route.id}.label`)).toBe(`route ${MARK} A ${MARK} T1`);
  expect(await see(`run-detail.timeline.marker.${verifier.id}.label`)).toBe(`verifier plan_conformance ${MARK} pass`);
  expect(screen.getByTestId(`run-detail.timeline.marker.${gate.id}`).getAttribute('data-state')).toBe('point');
  expect(screen.getByTestId(`run-detail.timeline.marker.${route.id}`).getAttribute('data-state')).toBe('point');
  expect(screen.getByTestId(`run-detail.timeline.marker.${verifier.id}`).getAttribute('data-state')).toBe('point');
  expect(screen.getByTestId('run-detail.timeline.lane.gates').contains(screen.getByTestId(`run-detail.timeline.marker.${gate.id}`))).toBe(true);
  expect(screen.getByTestId('run-detail.timeline.lane.router').contains(screen.getByTestId(`run-detail.timeline.marker.${route.id}`))).toBe(true);
  expect(screen.getByTestId('run-detail.timeline.lane.verifiers').contains(screen.getByTestId(`run-detail.timeline.marker.${verifier.id}`))).toBe(true);
});

test('a gate with both times is a bar labelled with its duration', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-point', ticket: 'FE-405' });
  const gate = log.appendEvent({
    run_id: 'run-point',
    type: 'gate',
    started_at: '2026-12-01T00:00:00.000Z',
    ended_at: '2026-12-01T00:00:53.000Z',
    status: 'ok',
    payload: { ...TYPECHECK, exit_code: 0 },
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-point', port);
  expect(await see(`run-detail.timeline.bar.${gate.id}.label`)).toBe(`gate npm run typecheck ${MARK} ok`);
  expect(await see(`run-detail.timeline.bar.${gate.id}.duration`)).toBe('53s');
  expect(screen.getByTestId(`run-detail.timeline.bar.${gate.id}`).getAttribute('data-state')).toBe('done');
  expect(screen.queryByTestId(`run-detail.timeline.marker.${gate.id}`)).toBeNull();
  expect(screen.getByTestId('run-detail.timeline.lane.gates').contains(screen.getByTestId(`run-detail.timeline.bar.${gate.id}`))).toBe(true);
});

test('a route with both times is a router bar with duration 3s', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-route-bar', ticket: 'FE-418' });
  const route = log.appendEvent({
    run_id: 'run-route-bar',
    type: 'route',
    started_at: '2026-12-01T00:00:06.000Z',
    ended_at: '2026-12-01T00:00:09.000Z',
    payload: ROUTE,
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-route-bar', port);
  expect(await see(`run-detail.timeline.bar.${route.id}.label`)).toBe(`route ${MARK} A ${MARK} T1`);
  expect(await see(`run-detail.timeline.bar.${route.id}.duration`)).toBe('3s');
  expect(screen.getByTestId(`run-detail.timeline.bar.${route.id}`).getAttribute('data-state')).toBe('done');
  expect(screen.queryByTestId(`run-detail.timeline.marker.${route.id}`)).toBeNull();
  expect(screen.getByTestId('run-detail.timeline.lane.router').contains(screen.getByTestId(`run-detail.timeline.bar.${route.id}`))).toBe(true);
});

test('a failing verifier bar has state failed', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-verify-fail', ticket: 'FE-419' });
  const verifier = log.appendEvent({
    run_id: 'run-verify-fail',
    type: 'verifier',
    started_at: '2026-12-01T00:16:00.000Z',
    ended_at: '2026-12-01T00:16:38.000Z',
    status: 'failed',
    payload: { verifier: 'ac_check', status: 'fail' },
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-verify-fail', port);
  expect(await see(`run-detail.timeline.bar.${verifier.id}.label`)).toBe(`ac_check ${MARK} fail`);
  expect(await see(`run-detail.timeline.bar.${verifier.id}.tip`)).toBe(`ac_check ${MARK} fail ${MARK} 38sverifier ac_check ${MARK} fail`);
  expect(screen.getByTestId(`run-detail.timeline.bar.${verifier.id}`).getAttribute('data-state')).toBe('failed');
  expect(screen.getByTestId('run-detail.timeline.lane.verifiers').contains(screen.getByTestId(`run-detail.timeline.bar.${verifier.id}`))).toBe(true);
});

test('a verifier that inspected nothing is a failed bar', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-verify-empty', ticket: 'FE-420' });
  const verifier = log.appendEvent({
    run_id: 'run-verify-empty',
    type: 'verifier',
    started_at: '2026-12-01T00:16:00.000Z',
    ended_at: '2026-12-01T00:16:04.000Z',
    status: 'failed',
    payload: { verifier: 'plan_conformance', status: 'inspected_nothing' },
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-verify-empty', port);
  expect(await see(`run-detail.timeline.bar.${verifier.id}.label`)).toBe(`plan_conformance ${MARK} inspected_nothing`);
  expect(await see(`run-detail.timeline.bar.${verifier.id}.tip`)).toBe(`plan_conformance ${MARK} inspected_nothing ${MARK} 4sverifier plan_conformance ${MARK} inspected_nothing`);
  expect(screen.getByTestId(`run-detail.timeline.bar.${verifier.id}`).getAttribute('data-state')).toBe('failed');
});

test('an older gate with a null ended_at stays a point marker with no duration', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-old-gate', ticket: 'FE-421' });
  const gate = log.appendEvent({
    run_id: 'run-old-gate',
    type: 'gate',
    started_at: '2026-12-01T00:12:00.000Z',
    status: 'failed',
    payload: TYPECHECK,
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-old-gate', port);
  expect(await see(`run-detail.timeline.marker.${gate.id}.label`)).toBe(`gate npm run typecheck ${MARK} failed`);
  expect(screen.getByTestId(`run-detail.timeline.marker.${gate.id}`).getAttribute('data-state')).toBe('point');
  expect(screen.queryByTestId(`run-detail.timeline.marker.${gate.id}.duration`)).toBeNull();
  expect(screen.queryByTestId(`run-detail.timeline.bar.${gate.id}`)).toBeNull();
});

test('a draft_pr number 212 is the router marker', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-open', ticket: 'FE-406' });
  const drafted = log.appendEvent({ run_id: 'run-open', type: 'draft_pr', started_at: '2026-12-01T00:17:00.000Z', payload: { number: 212 } });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-open', port);
  expect(await see(`run-detail.timeline.marker.${drafted.id}.label`)).toBe(`open_pr ${ARROW} PR #212`);
  expect(screen.getByTestId(`run-detail.timeline.marker.${drafted.id}`).getAttribute('data-state')).toBe('point');
  expect(screen.getByTestId('run-detail.timeline.lane.router').contains(screen.getByTestId(`run-detail.timeline.marker.${drafted.id}`))).toBe(true);
});

test('an approved wait shows the duration and axis compressed', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-band', ticket: 'FE-407' });
  log.appendEvent({
    run_id: 'run-band',
    type: 'run_status',
    started_at: '2026-12-01T00:01:00.000Z',
    status: 'awaiting_approval',
    payload: { from: 'planning', to: 'awaiting_approval' },
  });
  log.appendApproval({ run_id: 'run-band', plan_hash: writePlan(sb, 'FE-407', 'run-band'), approver: 'operator', client: 'cli', approved_at: '2026-12-01T00:05:12.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-band', port);
  expect(await see('run-detail.timeline.band')).toBe(`awaiting approval 4m 12s`);
  expect(await see('run-detail.timeline.axis.note')).toBe('axis compressed');
});

test('an open wait has no duration', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-open-wait', ticket: 'FE-408', status: 'awaiting_approval' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-open-wait', port);
  expect(await see('run-detail.timeline.band')).toBe('awaiting approval');
  expect(await see('run-detail.timeline.axis.note')).toBe('axis compressed');
});

test('a run that never waited has no band', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-none', ticket: 'FE-409' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-none', port);
  await screen.findByTestId('run-detail.timeline.lanes');
  expect(screen.queryByTestId('run-detail.timeline.band')).toBeNull();
  expect(screen.queryByTestId('run-detail.timeline.axis.note')).toBeNull();
});

test('planner bars follow insert order', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-order', ticket: 'FE-410' });
  log.upsertStep({ run_id: 'run-order', step: 'plan', role: 'planner', status: 'done', started_at: '2026-12-01T00:01:00.000Z', ended_at: '2026-12-01T00:02:00.000Z' });
  log.upsertStep({ run_id: 'run-order', step: 'write_tests', role: 'planner', status: 'done', started_at: '2026-12-01T00:03:00.000Z', ended_at: '2026-12-01T00:04:00.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-order', port);
  const plan = await screen.findByTestId('run-detail.timeline.bar.plan-1');
  const tests = screen.getByTestId('run-detail.timeline.bar.write_tests-1');
  expect(plan.compareDocumentPosition(tests) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(screen.queryByTestId('run-detail.timeline.bar.plan-1.purpose')).toBeNull();
  expect(screen.queryByTestId('run-detail.timeline.bar.write_tests-1.purpose')).toBeNull();
  expect(text('run-detail.timeline.bar.plan-1.tip')).toBe(`plan ${MARK} 1m 0sWrite the plan`);
  expect(text('run-detail.timeline.bar.write_tests-1.tip')).toBe(`write_tests ${MARK} 1m 0sWrite the frozen tests`);
  expect(screen.queryByTestId('run-detail.timeline.bar.plan-1.model')).toBeNull();
  expect(screen.queryByTestId('run-detail.timeline.bar.write_tests-1.model')).toBeNull();
});

test('six lanes render empty when the run has no steps and no events', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-empty', ticket: 'FE-411' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-empty', port);
  expect(await see('run-detail.timeline.lanes')).toBe('routercodeplanneragentbuilderagentgatescodeverifierscoderevieweragent');
});

test('the axis has matching ends and no ticks between them', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-axis', ticket: 'FE-412' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-axis', port);
  expect(await see('run-detail.timeline.axis.start')).toBe('0m 0s');
  expect(screen.queryByTestId('run-detail.timeline.axis.8')).toBeNull();
  expect(await see('run-detail.timeline.axis.end')).toBe('18m 40s');
  expect(await see('run-detail.timeline.subtitle')).toBe('18m 40s');
  expect(await see('run-detail.header.duration')).toBe('18m 40s');
  expect(screen.queryByTestId('run-detail.timeline.gap')).toBeNull();
  expect(screen.queryByTestId('run-detail.timeline.end')).toBeNull();
});

test('a 16ms refusal sits on a one-second axis and the route says refused', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, {
    run_id: 'run-short',
    ticket: 'FE-415',
    status: 'refused',
    tier: 'T2',
    started_at: '2026-11-29T11:08:41.180Z',
    ended_at: '2026-11-29T11:08:41.196Z',
  });
  const route = log.appendEvent({
    run_id: 'run-short',
    type: 'route',
    started_at: '2026-11-29T11:08:41.195Z',
    payload: { ...ROUTE, tier: 'T2', decision: 'refused', reason: 'Tier T2 is refused.' },
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-short', port);
  expect(await see('run-detail.timeline.axis.start')).toBe('0s');
  expect(await see('run-detail.timeline.axis.end')).toBe('1s');
  expect(await see(`run-detail.timeline.marker.${route.id}.label`)).toBe(`route ${MARK} A ${MARK} T2 ${MARK} refused`);
  const marker = screen.getByTestId(`run-detail.timeline.marker.${route.id}`);
  expect(Number.parseFloat(marker.style.left)).toBeLessThan(20);
  expect(marker.getAttribute('data-edge')).toBeNull();
  expect(screen.queryByTestId('run-detail.timeline.end')).toBeNull();
  expect(screen.queryByTestId('run-detail.timeline.gap')).toBeNull();
});

test('a timeout of 1m 48s marks the end and uses one unit shape', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, {
    run_id: 'run-timeout',
    ticket: 'FE-416',
    status: 'timeout',
    started_at: '2026-12-04T16:42:53.000Z',
    ended_at: '2026-12-04T16:44:41.000Z',
  });
  log.upsertStep({
    run_id: 'run-timeout',
    step: 'plan',
    role: 'planner',
    status: 'failed',
    started_at: '2026-12-04T16:42:55.000Z',
    ended_at: '2026-12-04T16:44:40.000Z',
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-timeout', port);
  expect(await see('run-detail.timeline.axis.start')).toBe('0m 0s');
  expect(await see('run-detail.timeline.axis.end')).toBe('1m 48s');
  expect(await see('run-detail.timeline.end')).toBe('timeout');
  expect(screen.getByTestId('run-detail.timeline.end').getAttribute('data-tone')).toBe('timeout');
  expect(screen.queryByTestId('run-detail.timeline.gap')).toBeNull();
});

test('a run that ends days after its last step stops the axis there', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, {
    run_id: 'run-gap',
    ticket: 'FE-417',
    status: 'refused',
    started_at: '2026-11-29T11:10:52.000Z',
    ended_at: '2026-12-04T03:02:17.000Z',
  });
  log.appendEvent({ run_id: 'run-gap', type: 'route', started_at: '2026-11-29T11:10:53.000Z', payload: ROUTE });
  log.upsertStep({
    run_id: 'run-gap',
    step: 'plan',
    role: 'planner',
    status: 'done',
    started_at: '2026-11-29T11:10:53.000Z',
    ended_at: '2026-11-29T11:11:16.000Z',
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-gap', port);
  expect(await see('run-detail.timeline.axis.start')).toBe('0s');
  expect(await see('run-detail.timeline.axis.end')).toBe('24s');
  expect(await see('run-detail.timeline.subtitle')).toBe('24s');
  expect(await see('run-detail.timeline.gap')).toBe('ended 4d 15h later, no events');
  expect(screen.queryByTestId('run-detail.timeline.axis.2')).toBeNull();
  expect(screen.queryByTestId('run-detail.timeline.end')).toBeNull();
  expect(Number.parseFloat(screen.getByTestId('run-detail.timeline.bar.plan-1').style.width)).toBeGreaterThan(50);
});

test('the legend lists the five names', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-legend', ticket: 'FE-413' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-legend', port);
  expect(await see('run-detail.timeline.legend.agent-step')).toBe('agent step');
  expect(await see('run-detail.timeline.legend.code-step')).toBe('code step');
  expect(await see('run-detail.timeline.legend.failed')).toBe('failed');
  expect(await see('run-detail.timeline.legend.human-wait')).toBe('human wait');
  expect(await see('run-detail.timeline.legend.context-used')).toBe('context used');
});

test('back-to-back short gates keep their order and take different sub-rows', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-pack-gates', ticket: 'FE-123' });
  const lint = log.appendEvent({
    run_id: 'run-pack-gates',
    type: 'gate',
    started_at: '2026-12-01T00:12:00.000Z',
    ended_at: '2026-12-01T00:12:02.000Z',
    status: 'ok',
    payload: { command: 'npm run lint', exit_code: 0, timed_out: false, log_path: 'evidence/gates/lint-1.log' },
  });
  const typecheck = log.appendEvent({
    run_id: 'run-pack-gates',
    type: 'gate',
    started_at: '2026-12-01T00:12:02.000Z',
    ended_at: '2026-12-01T00:12:06.000Z',
    status: 'ok',
    payload: { ...TYPECHECK, exit_code: 0 },
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-pack-gates', port);
  const first = await screen.findByTestId(`run-detail.timeline.bar.${lint.id}`);
  const second = screen.getByTestId(`run-detail.timeline.bar.${typecheck.id}`);
  expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(first.getAttribute('data-row')).not.toBe(second.getAttribute('data-row'));
  expect(screen.getByTestId('run-detail.timeline.lane.gates.track').getAttribute('data-rows')).not.toBe('1');
  expect(await see(`run-detail.timeline.bar.${lint.id}.label`)).toBe('lint');
  expect(await see(`run-detail.timeline.bar.${typecheck.id}.label`)).toBe('typecheck');
});

test('adjacent narrow builder bars pack into sub-rows and a quiet lane stays one row', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-pack-build', ticket: 'FE-123' });
  log.upsertStep({ run_id: 'run-pack-build', step: 'plan', role: 'planner', status: 'done', started_at: '2026-12-01T00:01:00.000Z', ended_at: '2026-12-01T00:03:10.000Z' });
  log.upsertStep({ run_id: 'run-pack-build', step: 'write_tests', role: 'builder', status: 'done', started_at: '2026-12-01T00:06:32.000Z', ended_at: '2026-12-01T00:06:57.000Z' });
  log.upsertStep({ run_id: 'run-pack-build', step: 'build', role: 'builder', status: 'done', started_at: '2026-12-01T00:07:00.000Z', ended_at: '2026-12-01T00:07:31.000Z' });
  log.upsertStep({ run_id: 'run-pack-build', step: 'fix-1', role: 'builder', status: 'done', started_at: '2026-12-01T00:07:34.000Z', ended_at: '2026-12-01T00:07:52.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-pack-build', port);
  const tests = await screen.findByTestId('run-detail.timeline.bar.write_tests-1');
  const build = screen.getByTestId('run-detail.timeline.bar.build-1');
  const fix = screen.getByTestId('run-detail.timeline.bar.fix-1-1');
  expect(tests.getAttribute('data-row')).not.toBe(build.getAttribute('data-row'));
  expect(screen.getByTestId('run-detail.timeline.lane.builder.track').getAttribute('data-rows')).not.toBe('1');
  expect(screen.getByTestId('run-detail.timeline.lane.planner.track').getAttribute('data-rows')).toBe('1');
  expect(fix.getAttribute('data-row')).not.toBeNull();
});

test('a cramped agent bar shows one short caption and keeps purpose on the tip', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-cramp', ticket: 'FE-123' });
  log.upsertStep({
    run_id: 'run-cramp',
    step: 'write_tests',
    role: 'builder',
    model: 'gpt-5.3-codex-high',
    status: 'done',
    started_at: '2026-12-01T00:06:32.000Z',
    ended_at: '2026-12-01T00:06:57.000Z',
  });
  log.appendEvent({
    run_id: 'run-cramp',
    type: 'usage',
    step: 'write_tests',
    attempt: 1,
    started_at: '2026-12-01T00:06:57.000Z',
    cost_usd: 0.1,
    usage_source: 'reported',
    context_used: 92000,
    context_window: 272000,
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-cramp', port);
  const bar = await screen.findByTestId('run-detail.timeline.bar.write_tests-1');
  expect(bar.getAttribute('data-cramped')).toBe('');
  expect(await see('run-detail.timeline.bar.write_tests-1.step')).toBe('write_tests');
  expect(await see('run-detail.timeline.bar.write_tests-1.duration')).toBe('25s');
  expect(screen.queryByTestId('run-detail.timeline.bar.write_tests-1.model')).toBeNull();
  expect(screen.queryByTestId('run-detail.timeline.bar.write_tests-1.purpose')).toBeNull();
  expect(screen.queryByTestId('run-detail.timeline.bar.write_tests-1.context')).toBeNull();
  expect(await see('run-detail.timeline.bar.write_tests-1.tip')).toBe('write_tests · 25sgpt-5.3-codex-high · Write the frozen tests92,000 / 272,000 ctx');
});

test('plan and review-1 on the compressed 18m 40s axis keep purpose inline', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-mid', ticket: 'FE-123' });
  log.appendEvent({
    run_id: 'run-mid',
    type: 'run_status',
    started_at: '2026-12-01T00:01:00.000Z',
    status: 'awaiting_approval',
    payload: { from: 'planning', to: 'awaiting_approval' },
  });
  log.appendApproval({ run_id: 'run-mid', plan_hash: writePlan(sb, 'FE-123', 'run-mid'), approver: 'operator', client: 'cli', approved_at: '2026-12-01T00:05:12.000Z' });
  log.upsertStep({ run_id: 'run-mid', step: 'plan', role: 'planner', status: 'done', started_at: '2026-12-01T00:05:20.000Z', ended_at: '2026-12-01T00:07:30.000Z' });
  log.upsertStep({ run_id: 'run-mid', step: 'write_tests', role: 'builder', status: 'done', started_at: '2026-12-01T00:08:00.000Z', ended_at: '2026-12-01T00:08:25.000Z' });
  log.upsertStep({ run_id: 'run-mid', step: 'review-1', role: 'reviewer', status: 'done', started_at: '2026-12-01T00:16:30.000Z', ended_at: '2026-12-01T00:18:20.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-mid', port);
  const plan = await screen.findByTestId('run-detail.timeline.bar.plan-1');
  const tests = screen.getByTestId('run-detail.timeline.bar.write_tests-1');
  const review = screen.getByTestId('run-detail.timeline.bar.review-1-1');
  expect(plan.getAttribute('data-cramped')).toBeNull();
  expect(review.getAttribute('data-cramped')).toBeNull();
  expect(tests.getAttribute('data-cramped')).toBe('');
  expect(await see('run-detail.timeline.bar.plan-1.purpose')).toBe('Write the plan');
  expect(await see('run-detail.timeline.bar.review-1-1.purpose')).toBe('Review the diff');
  expect(screen.queryByTestId('run-detail.timeline.bar.write_tests-1.purpose')).toBeNull();
});

test('a wide bar still shows purpose and context inline', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-wide', ticket: 'FE-123' });
  log.upsertStep({
    run_id: 'run-wide',
    step: 'build',
    role: 'builder',
    model: 'gpt-5.3-codex-high',
    status: 'done',
    started_at: '2026-12-01T00:08:00.000Z',
    ended_at: '2026-12-01T00:12:00.000Z',
  });
  log.appendEvent({
    run_id: 'run-wide',
    type: 'usage',
    step: 'build',
    attempt: 1,
    started_at: '2026-12-01T00:12:00.000Z',
    cost_usd: 0.1,
    usage_source: 'reported',
    context_used: 146688,
    context_window: 272000,
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-wide', port);
  const bar = await screen.findByTestId('run-detail.timeline.bar.build-1');
  expect(bar.getAttribute('data-cramped')).toBeNull();
  expect(await see('run-detail.timeline.bar.build-1.purpose')).toBe('Implement the plan');
  expect(await see('run-detail.timeline.bar.build-1.context')).toBe('146688 / 272000');
  expect(await see('run-detail.timeline.bar.build-1.tip')).toBe(`build ${MARK} 4m 0sgpt-5.3-codex-high ${MARK} Implement the plan146,688 / 272,000 ctx`);
});

test('a bar past left 72 anchors its caption to the end', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-edge', ticket: 'FE-123' });
  log.upsertStep({
    run_id: 'run-edge',
    step: 'review-1',
    role: 'reviewer',
    status: 'done',
    started_at: '2026-12-01T00:16:30.000Z',
    ended_at: '2026-12-01T00:18:20.000Z',
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-edge', port);
  const bar = await screen.findByTestId('run-detail.timeline.bar.review-1-1');
  expect(bar.getAttribute('data-edge')).toBe('end');
});

test('close point markers take different sub-rows', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-pack-marks', ticket: 'FE-123' });
  const first = log.appendEvent({
    run_id: 'run-pack-marks',
    type: 'verifier',
    started_at: '2026-12-01T00:16:00.000Z',
    payload: { verifier: 'plan_conformance', status: 'pass' },
  });
  const second = log.appendEvent({
    run_id: 'run-pack-marks',
    type: 'verifier',
    started_at: '2026-12-01T00:16:01.000Z',
    payload: { verifier: 'ac_check', status: 'pass' },
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-pack-marks', port);
  const a = await screen.findByTestId(`run-detail.timeline.marker.${first.id}`);
  const b = screen.getByTestId(`run-detail.timeline.marker.${second.id}`);
  expect(a.getAttribute('data-row')).not.toBe(b.getAttribute('data-row'));
  expect(screen.getByTestId('run-detail.timeline.lane.verifiers.track').getAttribute('data-rows')).not.toBe('1');
});

test('a running step is open and shows no duration', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-live', ticket: 'FE-414', status: 'building', ended_at: undefined });
  log.upsertStep({ run_id: 'run-live', step: 'build', role: 'builder', status: 'running', started_at: '2026-12-01T00:08:00.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-live', port);
  await screen.findByTestId('run-detail.timeline.bar.build-1');
  expect(screen.getByTestId('run-detail.timeline.bar.build-1').getAttribute('data-state')).toBe('running');
  expect(screen.queryByTestId('run-detail.timeline.bar.build-1.duration')).toBeNull();
});

test('the event log sits on the run screen', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-log', ticket: 'FE-210' });
  openRaw(sb.dbPath).exec(
    `INSERT INTO events (id, run_id, type, role, step, started_at, payload_json) VALUES
      (4, 'run-log', 'usage', 'builder', 'build', '2026-03-01T10:04:00.000Z', NULL),
      (5, 'run-log', 'usage', 'reviewer', 'review-1', '2026-03-01T10:05:00.000Z', NULL),
      (6, 'run-log', 'usage', 'builder', 'fix-1', '2026-03-01T10:06:00.000Z', NULL),
      (7, 'run-log', 'gate', NULL, NULL, '2026-03-01T10:07:00.000Z', '{')`,
  );
  log.appendApproval({
    run_id: 'run-log',
    plan_hash: 'abc123',
    approver: 'operator',
    client: 'cli',
    approved_at: '2026-03-01T10:03:00.000Z',
  });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-log/events', port);
  expect(await see('run-detail.log.row.6.time')).toBe('10:06:00');
  expect(text('run-detail.log.row.5.time')).toBe('10:05:00');
  expect(text('run-detail.log.row.4.time')).toBe('10:04:00');
  expect(text('run-detail.log.row.7.detail')).toBe('events.7.payload');
  expect(text('run-detail.log.row.approval.abc123.detail')).toBe('approvals row \u00b7 plan abc123 \u00b7 operator \u00b7 cli');
  expect(text('run-detail.tabs.event-log')).toBe('Event log');
  const ids = screen.getAllByTestId(/^run-detail\.log\.row\.\d+$/).map((node) => {
    const id = node.getAttribute('data-testid');
    return id === null ? '' : id.slice('run-detail.log.row.'.length);
  });
  expect(ids).toEqual(['7', '6', '5', '4']);
});

test('a step path is not this route', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-step', ticket: 'FE-123' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-step/implement/2', port);
  await screen.findByRole('heading', { name: 'Runs' });
  expect(window.location.pathname).toBe('/runs');
});

test('a step label links to that attempt and opens the step page', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-rows', ticket: 'FE-206' });
  log.upsertStep({ run_id: 'run-rows', step: 'plan', attempt: 1, role: 'planner', status: 'done', started_at: '2026-12-01T00:00:10.000Z', ended_at: '2026-12-01T00:01:00.000Z' });
  log.upsertStep({ run_id: 'run-rows', step: 'build', attempt: 1, role: 'builder', status: 'done', started_at: '2026-12-01T00:02:00.000Z', ended_at: '2026-12-01T00:03:00.000Z' });
  log.upsertStep({ run_id: 'run-rows', step: 'build', attempt: 2, role: 'builder', status: 'done', started_at: '2026-12-01T00:04:00.000Z', ended_at: '2026-12-01T00:05:00.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('/runs/run-rows', port);
  expect(await see('run-detail.steps.plan-1.label')).toBe('plan');
  expect(screen.getByTestId('run-detail.steps.plan-1.label').getAttribute('href')).toBe('/runs/run-rows/steps/plan/1');
  expect(text('run-detail.steps.build-1.label')).toBe('build');
  expect(screen.getByTestId('run-detail.steps.build-1.label').getAttribute('href')).toBe('/runs/run-rows/steps/build/1');
  expect(text('run-detail.steps.build-2.label')).toBe('build \u00b7 attempt 2');
  expect(screen.getByTestId('run-detail.steps.build-2.label').getAttribute('href')).toBe('/runs/run-rows/steps/build/2');
  expect(text('run-detail.steps.total.label')).toBe('3 steps');
  expect(screen.getByTestId('run-detail.steps.total.label').tagName).toBe('TD');
  click('run-detail.steps.plan-1.label');
  expect(window.location.pathname).toBe('/runs/run-rows/steps/plan/1');
  expect(await see('step-detail.request.role')).toBe('planner');
  expect(text('step-detail.prompt.gap')).toBe('missing');
});

test('a passed run with no outcome 8 days after the end says outcome missing', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-1', ticket: 'FE-123', ended_at: '2026-12-01T00:00:00.000Z' });
  log.close();
  const port = await start(createFakeProcessTable(), createFakeDeps({ start: Date.parse('2026-12-09T00:00:00.000Z') }));
  await show('/runs/run-1', port);
  expect(await see('run-detail.gap.outcome missing')).toBe('outcome missing');
});

test('a passed run that ended 6 days ago does not say outcome missing', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-1', ticket: 'FE-123', ended_at: '2026-12-03T00:00:00.000Z' });
  log.close();
  const port = await start(createFakeProcessTable(), createFakeDeps({ start: Date.parse('2026-12-09T00:00:00.000Z') }));
  await show('/runs/run-1', port);
  expect(await see('run-detail.header.title')).toBe('FE-123');
  expect(screen.queryByTestId('run-detail.gap.outcome missing')).toBeNull();
});

test('a passed run that ended exactly 7 days ago says outcome missing', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-1', ticket: 'FE-123', ended_at: '2026-12-01T00:00:00.000Z' });
  log.close();
  const port = await start(createFakeProcessTable(), createFakeDeps({ start: Date.parse('2026-12-08T00:00:00.000Z') }));
  await show('/runs/run-1', port);
  expect(await see('run-detail.gap.outcome missing')).toBe('outcome missing');
});

test('a passed run with an outcome row does not say outcome missing', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-1', ticket: 'FE-123', ended_at: '2026-12-01T00:00:00.000Z' });
  log.appendOutcome({ run_id: 'run-1', outcome: 'accepted', recorded_at: '2026-12-02T00:00:00.000Z' });
  log.close();
  const port = await start(createFakeProcessTable(), createFakeDeps({ start: Date.parse('2026-12-09T00:00:00.000Z') }));
  await show('/runs/run-1', port);
  expect(await see('run-detail.header.title')).toBe('FE-123');
  expect(screen.queryByTestId('run-detail.gap.outcome missing')).toBeNull();
});

test('a run row with no run folder names runs/example-frontend/FE-123 and still shows the ticket', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, {
    run_id: 'run-1',
    ticket: 'FE-123',
    ended_at: '2026-12-02T00:00:00.000Z',
  });
  log.close();
  const port = await start(createFakeProcessTable(), createFakeDeps({ start: Date.parse('2026-12-02T00:00:00.000Z') }));
  await show('/runs/run-1', port);
  expect(await see('run-detail.gap.runs/example-frontend/FE-123')).toBe('runs/example-frontend/FE-123');
  expect(text('run-detail.header.title')).toBe('FE-123');
});

test('a valid event id and a malformed payload are both shown', async () => {
  const sb = home();
  createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-1', ticket: 'FE-123', ended_at: '2026-12-01T00:00:00.000Z' });
  openRaw(sb.dbPath).prepare(
    `INSERT INTO events (id, run_id, type, started_at, payload_json) VALUES
      (1, 'run-1', 'loop', '2026-12-01T00:00:00.000Z', '{"kind":"fix"}'),
      (2, 'run-1', 'gate', '2026-12-01T00:01:00.000Z', '{')`,
  ).run();
  log.close();
  const port = await start(createFakeProcessTable(), createFakeDeps({ start: Date.parse('2026-12-01T00:00:00.000Z') }));
  await show('/runs/run-1', port);
  expect(await see('run-detail.gap.events.2.payload')).toBe('events.2.payload');
  click('run-detail.tabs.event-log');
  expect(await see('run-detail.log.row.1.id')).toBe('1');
});
