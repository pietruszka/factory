// @vitest-environment jsdom
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { cleanup, render, screen } from '@testing-library/react';
import { createHashRouter, RouterProvider } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect';
import { openEventLog, type EventLog } from '../../src/event-log/open';
import type { RunInput } from '../../src/event-log/schema';
import { createFakeProcessTable, type FakeProcessTable } from '../../src/ports/process-table';
import { click } from '../support/click';
import { runCapture } from '../support/cli-harness';
import { eventLogSandbox, runInput, track, type EventLogSandbox } from '../support/event-log';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps';
import { cleanupStatusTest, pointEnvAt } from '../support/status';
import { text } from '../support/text';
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

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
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

async function show(hash: string, port: number): Promise<void> {
  window.location.hash = hash;
  stubServer(port);
  render(<RouterProvider router={createHashRouter(routes)} />);
}

async function see(id: string): Promise<string> {
  await screen.findByTestId(id);
  return text(id);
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
  await show('#/FE-201', port);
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
  await show('#/FE-202', port);
  expect(await see('run-detail.header.fix-loops')).toBe('1 / 2');
});

test('awaiting approval shows plan hash abc123', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-wait', ticket: 'FE-205', status: 'awaiting_approval', ended_at: undefined });
  log.appendApproval({ run_id: 'run-wait', plan_hash: 'abc123', approver: 'operator', client: 'cli', approved_at: '2026-12-01T00:05:12.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  const events = await httpGet(port, '/api/runs/run-wait/events') as { events: { type: string }[] };
  expect(events.events.map((event) => event.type)).not.toContain('approval');
  await show('#/FE-205', port);
  expect(await see('run-detail.header.plan-hash')).toBe('abc123');
});

test('a passed run with plan hash abc123 does not show it', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-passed', ticket: 'FE-205b' });
  log.appendApproval({ run_id: 'run-passed', plan_hash: 'abc123', approver: 'operator', client: 'cli', approved_at: '2026-12-01T00:05:12.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('#/FE-205b', port);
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
  await show('#/FE-206', port);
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
  await show('#/FE-207', port);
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
  await show('#/FE-207b', port);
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
  log.appendApproval({ run_id: 'run-clock', plan_hash: 'abc123', approver: 'operator', client: 'cli', approved_at: '2026-12-01T00:05:12.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('#/FE-208', port);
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
  await show('#/FE-209', port);
  expect(await see('run-detail.header.tokens-in')).toBe('15');
  expect(await see('run-detail.header.cache-read')).toBe('cache read 3');
  expect(await see('run-detail.header.tokens-out')).toBe('6');
  expect(await see('run-detail.header.reasoning')).toBe('reasoning 1');
  expect(await see('run-detail.steps.total.tokens')).toBe('15 / 6');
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
  await show('#/FE-210', port);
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
  await show('#/FE-211', port);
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
  await show('#/FE-212', port);
  expect(await see('run-detail.header.base')).toBe('4e1c9a2');
  expect(await see('run-detail.header.config')).toBe('sha256:7be0');
  expect(await see('run-detail.header.pr')).toBe('PR #212');
  expect(screen.getByTestId('run-detail.header.pr').tagName).not.toBe('A');
});

test('one run opens and two runs list a chooser until one is chosen', async () => {
  const alone = home();
  const aloneLog = openLog(alone);
  insertRun(aloneLog, { run_id: 'run-only', ticket: 'FE-123' });
  aloneLog.close();
  const alonePort = await start(createFakeProcessTable());
  await show('#/FE-123', alonePort);
  expect(await see('run-detail.header.title')).toBe('FE-123');
  expect(await see('run-detail.header.run')).toBe('run-only');
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = '';
  await Promise.all(openInspectServers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  cleanupStatusTest();

  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-a', ticket: 'FE-123', repo: 'repo-a', started_at: '2026-12-01T00:00:00.000Z', ended_at: '2026-12-01T00:01:00.000Z' });
  log.appendEvent({ run_id: 'run-a', type: 'run_status', started_at: '2026-12-01T00:01:00.000Z', status: 'passed', payload: { from: 'building', to: 'passed' } });
  insertRun(log, { run_id: 'run-b', ticket: 'FE-123', repo: 'repo-b', started_at: '2026-12-02T00:00:00.000Z', ended_at: '2026-12-02T00:01:00.000Z' });
  log.appendEvent({ run_id: 'run-b', type: 'run_status', started_at: '2026-12-02T00:01:00.000Z', status: 'passed', payload: { from: 'building', to: 'passed' } });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('#/FE-123', port);
  expect(screen.queryByTestId('run-detail.header.cost')).toBeNull();
  expect(await see('run-detail.chooser.run-b')).toBe('run-b repo-b passed');
  expect(await see('run-detail.chooser.run-a')).toBe('run-a repo-a passed');
  const order = screen.getAllByTestId(/^run-detail\.chooser\.run-/).map((row) => row.getAttribute('data-testid'));
  expect(order).toEqual(['run-detail.chooser.run-b', 'run-detail.chooser.run-a']);
  click('run-detail.chooser.run-b');
  expect(window.location.hash).toBe('#/FE-123?run=run-b');
  expect(await see('run-detail.header.run')).toBe('run-b');
});

test('an unknown ticket says there is no run', async () => {
  const sb = home();
  const log = openLog(sb);
  log.close();
  const port = await start(createFakeProcessTable());
  await show('#/FE-999', port);
  expect(await see('run-detail.empty')).toBe('No run for FE-999');
  click('app.nav.runs');
  expect(window.location.hash).toBe('#/runs');
});

test('the run page has no files tab, event log link, or write control', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-plain', ticket: 'FE-216' });
  log.upsertStep({ run_id: 'run-plain', step: 'plan', status: 'done', started_at: '2026-12-01T00:01:00.000Z', ended_at: '2026-12-01T00:02:00.000Z' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('#/FE-216', port);
  expect(await see('run-detail.steps.heading')).toBe('Steps');
  expect(screen.queryByRole('tab', { name: 'Files' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Event log' })).toBeNull();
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
  await show('#/FE-301', port);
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
  await show('#/FE-302', port);
  expect(await see('run-detail.header.cost')).toBe('$0.65');
  expect(await see('run-detail.header.cost-label')).toBe('reported + est.');
  expect(await see('run-detail.header.cost-detail')).toBe('$0.40 reported + $0.25 est.');
});

test('no priced usage is a dash', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-none', ticket: 'FE-303' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('#/FE-303', port);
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
  await show('#/FE-304', port);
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
  await show('#/FE-305', port);
  expect(await see('run-detail.header.duration')).toBe('1m 0s');
  expect(screen.queryByTestId('run-detail.header.approval-wait')).toBeNull();
});

test('an open phase uses the injected clock', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-open', ticket: 'FE-306', status: 'building', started_at: '2026-12-01T00:00:00.000Z', ended_at: undefined });
  log.close();
  const port = await start(createFakeProcessTable(), createFakeDeps({ start: Date.parse('2026-12-01T00:03:00.000Z') }));
  await show('#/FE-306', port);
  expect(await see('run-detail.header.duration')).toBe('3m 0s');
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
  await show('#/FE-307', port);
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
  await show('#/FE-308', port);
  expect(await see('run-detail.steps.total.approval')).toBe('operator \u00b7 cli');
});

test('a step hash is not this route', async () => {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, { run_id: 'run-step', ticket: 'FE-123' });
  log.close();
  const port = await start(createFakeProcessTable());
  await show('#/FE-123/implement/2', port);
  await screen.findByRole('heading', { name: 'Runs' });
  expect(window.location.hash).toBe('#/runs');
});
