// @vitest-environment jsdom
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { notifyManager } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { http as mockHttp, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import * as stepClock from '../../ui/format';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect';
import { openEventLog, type EventLog } from '../../src/event-log/open';
import type { RunInput } from '../../src/event-log/schema';
import { createFakeProcessTable, type FakeProcessTable } from '../../src/ports/process-table';
import { createRunFolder } from '../../src/run-folder/create';
import { runFolderPath } from '../../src/run-folder/path';
import { approvalHash } from '../../src/run-folder/progress';
import { runCapture } from '../support/cli-harness';
import { click } from '../support/click';
import { eventLogSandbox, runInput, track, type EventLogSandbox } from '../support/event-log';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps';
import { cleanupStatusTest, pointEnvAt } from '../support/status';
import { openAt } from '../support/render-routes';
import { see, text } from '../support/text';
import { routes } from '../../ui/routes';

const REPO = 'example-frontend';
const TICKET = 'FE-123';
const RUN = 'run-1';
const DAY = '2026-12-02T00:00:00.000Z';
const DAY_BEFORE = '2026-12-01T00:00:00.000Z';
const require = createRequire(import.meta.url);
const START = '2026-12-01T11:18:43.000Z';
const GIT = 'diff --git a/src/list.ts b/src/list.ts';
const DASH = '\u2013';

beforeEach(() => {
  vi.spyOn(stepClock, 'viewerZone').mockReturnValue('UTC');
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  notifyManager.setScheduler((callback) => {
    setTimeout(callback, 0);
  });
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
  return track(openEventLog({ env: sb.env, deps: createFakeDeps({ start: Date.parse(DAY) }) }));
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

function insertRun(log: EventLog, fields: Partial<RunInput> = {}): void {
  log.insertRun(runInput({
    run_id: RUN,
    flow: 'A',
    status: 'passed',
    repo: REPO,
    ticket: TICKET,
    started_at: DAY_BEFORE,
    ended_at: '2026-12-01T00:18:40.000Z',
    ...fields,
  }));
}

function writeRunFile(sb: EventLogSandbox, name: string, body: string): void {
  const relative = name.startsWith('runs/') ? name : join('runs', RUN, name);
  const path = join(runFolderPath(sb.env, REPO, TICKET), relative);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

async function openBuild(options: {
  attempt?: number;
  endedAt?: string;
  deps?: FakeDeps;
  files?: Readonly<Record<string, string>>;
  usage?: Parameters<EventLog['appendEvent']>[0];
  plan?: boolean;
} = {}): Promise<void> {
  const attempt = options.attempt ?? 1;
  const sb = home();
  createRunFolder({ env: sb.env, repo: REPO, ticket: TICKET });
  for (const [name, body] of Object.entries(options.files ?? {})) writeRunFile(sb, name, body);
  if (options.plan === true) {
    writeRunFile(sb, 'context/pack.json', `${JSON.stringify({
      criteria: [{ ac: 1, text: 'Show the list' }],
      protected_globs: [],
    })}\n`);
    writeRunFile(sb, 'plan.md', [
      '---',
      'allowed_paths:',
      '  - src/list.ts',
      'deny_paths: []',
      'ac_checks:',
      '  - ac: 1',
      '    test: test/list.test.ts::shows the list',
      'open_questions: []',
      '---',
      '',
      'Build the list.',
      '',
    ].join('\n'));
  }
  const log = openLog(sb);
  insertRun(log, options.endedAt === undefined ? {} : { ended_at: options.endedAt });
  log.upsertStep({
    run_id: RUN,
    step: 'build',
    attempt,
    role: 'builder',
    status: 'done',
    started_at: '2026-12-01T00:01:00.000Z',
    ended_at: '2026-12-01T00:02:00.000Z',
  });
  if (options.usage !== undefined) log.appendEvent(options.usage);
  log.close();
  const port = await start(createFakeProcessTable(), options.deps);
  await show(`/runs/${RUN}/steps/build/${attempt}`, port);
}

test('the build step shows the saved prompt', async () => {
  await openBuild({ files: { 'runs/run-1/prompts/build.md': 'Write the list view.' } });
  expect(await see('step-detail.prompt.body')).toBe('Write the list view.');
  expect(text('step-detail.request.role')).toBe('builder');
  expect(text('step-detail.review.gap')).toBe('none');
});

test('a missing prompt on a run that ended a day ago is missing', async () => {
  await openBuild({
    endedAt: DAY_BEFORE,
    deps: createFakeDeps({ start: Date.parse(DAY) }),
  });
  expect(await see('step-detail.prompt.gap')).toBe('missing');
});

test('a missing prompt on a run that ended 30 days ago is missing', async () => {
  await openBuild({
    endedAt: DAY_BEFORE,
    deps: createFakeDeps({ start: Date.parse('2026-12-31T00:00:00.000Z') }),
  });
  expect(await see('step-detail.prompt.gap')).toBe('missing');
});

test('a reported step shows each token component as reported', async () => {
  await openBuild({
    usage: {
      run_id: RUN,
      type: 'usage',
      step: 'build',
      attempt: 1,
      started_at: '2026-12-01T00:02:00.000Z',
      input_tokens: 45279,
      output_tokens: 4,
      cache_read_tokens: 2,
      cache_write_tokens: 1,
      reasoning_tokens: 3,
      cost_usd: 0.1,
      usage_source: 'reported',
    },
  });
  expect(await see('step-detail.tokens.input')).toBe('45,279 reported');
  expect(text('step-detail.tokens.output')).toBe('4 reported');
  expect(text('step-detail.tokens.cache-read')).toBe('2 reported');
  expect(text('step-detail.tokens.cache-write')).toBe('1 reported');
  expect(text('step-detail.tokens.reasoning')).toBe('3 reported');
});

test('an estimated total with a null input column names that column', async () => {
  await openBuild({
    usage: {
      run_id: RUN,
      type: 'usage',
      step: 'build',
      attempt: 1,
      started_at: '2026-12-01T00:02:00.000Z',
      cost_usd: 0.8,
      usage_source: 'estimated',
    },
  });
  expect(await see('step-detail.cost')).toBe('$0.80 est.');
  expect(text('step-detail.gap.input_tokens')).toBe('input_tokens absent');
});

interface BuilderPayload {
  changes: Array<{ path: string; kind: string }>;
  run_total: { files: number; added: number; removed: number } | null;
}

function builderOf(body: unknown): { diff: string | null; builder_outputs: BuilderPayload | null; plan_outputs: unknown; outputs: { state: string | null } } {
  return (body as { step: { diff: string | null; builder_outputs: BuilderPayload | null; plan_outputs: unknown; outputs: { state: string | null } } }).step;
}

function scopeEvent(step: string, startedAt: string, changes: Array<{ path: string; kind: 'added' | 'modified' | 'deleted' }>): CaseEvent {
  return {
    type: 'write_scope',
    started_at: startedAt,
    step,
    attempt: 1,
    payload: { changes, restored: [] },
  };
}

function fiveFilePatch(): string {
  const added = Array.from({ length: 156 }, () => '+added').join('\n');
  const removed = Array.from({ length: 41 }, () => '-removed').join('\n');
  const hunk = (path: string, body: string): string => [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    '@@ -1,1 +1,1 @@',
    body,
  ].join('\n');
  return [
    hunk('src/one.ts', `${added}\n${removed}`),
    hunk('src/two.ts', ' context'),
    hunk('src/three.ts', ' context'),
    hunk('src/four.ts', ' context'),
    'diff --git a/src/five.bin b/src/five.bin\nGIT binary patch\nliteral 0\n',
  ].join('\n');
}

test('a done build with no write_scope shows the run total and no file list', async () => {
  const port = await openCase({
    stepStatus: 'done',
    endedAt: '2026-12-01T11:20:00.000Z',
    files: {
      'evidence/diff.patch': 'diff --git a/src/list.ts b/src/list.ts\nindex 0000000..1111111\n',
    },
  });
  const built = builderOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  expect(built.builder_outputs?.changes).toEqual([]);
  expect(built.builder_outputs?.run_total).toEqual({ files: 1, added: 0, removed: 0 });
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.run-total')).toBe(`run total +0 \u22120 in 1 file`);
  expect(screen.queryByTestId('step-detail.outputs.file.src/list.ts')).toBeNull();
  expect(screen.queryByTestId('step-detail.diff')).toBeNull();
  expect(text('step-detail.review.gap')).toBe('none');
});

test('attempt 2 shows the later prompt file', async () => {
  await openBuild({
    attempt: 2,
    files: {
      'runs/run-1/prompts/build.md': 'Write the list view.',
      'runs/run-1/prompts/build-2.md': 'Write the list again.',
    },
  });
  expect(await see('step-detail.prompt.body')).toBe('Write the list again.');
});

test('the step shows the plan slice', async () => {
  await openBuild({ plan: true });
  expect(await see('step-detail.plan.1.ac')).toBe('AC-1');
  expect(text('step-detail.plan.1.text')).toBe('Show the list');
  expect(text('step-detail.plan.1.check')).toBe('test/list.test.ts::shows the list');
});

const PLAN = [
  '---',
  'allowed_paths:',
  '  - src/app.ts',
  'deny_paths: []',
  'ac_checks:',
  '  - ac: 1',
  '    test: "test/a.test.ts::first criterion"',
  '  - ac: 2',
  '    test: "test/b.test.ts::second criterion"',
  'open_questions: []',
  '---',
  '',
  '# Plan',
  '',
  'Two criteria.',
  '',
].join('\n');

const APPROVED_AT = '2026-12-01T11:04:02.000Z';

function packBody(report: boolean): string {
  const pack: {
    criteria: Array<{ ac: number; text: string }>;
    protected_globs: string[];
    gates?: { test_report: string };
  } = {
    criteria: [
      { ac: 1, text: 'First criterion' },
      { ac: 2, text: 'Second criterion' },
    ],
    protected_globs: [],
  };
  if (report) pack.gates = { test_report: 'reports/junit.xml' };
  return `${JSON.stringify(pack)}\n`;
}

async function openPlan(options: {
  report?: boolean;
  approval?: 'current' | 'none' | 'changed';
  status?: 'passed' | 'awaiting_approval';
  plan?: boolean;
} = {}): Promise<{ port: number; hash: string }> {
  const report = options.report ?? true;
  const approval = options.approval ?? 'current';
  const sb = home();
  createRunFolder({ env: sb.env, repo: REPO, ticket: TICKET });
  if (options.plan !== false) writeRunFile(sb, 'plan.md', PLAN);
  writeRunFile(sb, 'context/pack.json', packBody(report));
  writeRunFile(sb, 'runs/run-1/prompts/plan.md', 'Write the plan.');
  writeRunFile(sb, 'evidence/diff.patch', 'diff --git a/src/app.ts b/src/app.ts\n');
  const hash = approvalHash(PLAN);
  const log = openLog(sb);
  insertRun(log, { status: options.status ?? 'passed' });
  log.upsertStep({
    run_id: RUN,
    step: 'plan',
    attempt: 1,
    role: 'planner',
    status: 'done',
    started_at: '2026-12-01T00:01:00.000Z',
    ended_at: '2026-12-01T00:02:00.000Z',
  });
  log.upsertStep({
    run_id: RUN,
    step: 'build',
    attempt: 1,
    role: 'builder',
    status: 'done',
    started_at: '2026-12-01T00:03:00.000Z',
    ended_at: '2026-12-01T00:04:00.000Z',
  });
  log.appendEvent({
    run_id: RUN,
    type: 'review',
    started_at: '2026-12-01T00:05:00.000Z',
    status: 'failed',
    payload: { verdict: 'changes_requested', outcome: 'changes_requested', problems: ['The list ignores the query.'] },
  });
  if (approval === 'current') {
    log.appendApproval({ run_id: RUN, plan_hash: hash, approver: 'operator', client: 'cli', approved_at: APPROVED_AT });
    writeRunFile(sb, 'plan.approved', `hash: ${hash}\napprover: operator\nclient: cli\napproved_at: ${APPROVED_AT}\n`);
  }
  if (approval === 'changed') {
    const old = 'a'.repeat(64);
    log.appendApproval({ run_id: RUN, plan_hash: old, approver: 'operator', client: 'cli', approved_at: APPROVED_AT });
    writeRunFile(sb, 'plan.approved', `hash: ${old}\napprover: operator\nclient: cli\napproved_at: ${APPROVED_AT}\n`);
  }
  log.close();
  const port = await start(createFakeProcessTable());
  await show(`/runs/${RUN}/steps/plan/1`, port);
  return { port, hash };
}

test('a plan step shows the ac counts, the note and the plan slice link', async () => {
  await openPlan();
  expect(await see('step-detail.outputs.count')).toBe('2 ACs');
  expect(text('step-detail.outputs.split')).toBe('2 tests · 0 manual checks');
  expect(text('step-detail.outputs.note')).toBe('plan.md · approvals');
  expect(text('step-detail.outputs.link')).toBe('Plan slice ↓');
});

test('a plan step shows the first 8 characters of the plan hash', async () => {
  const { port, hash } = await openPlan();
  expect(await see('step-detail.outputs.hash')).toBe(`sha256 ${hash.slice(0, 8)}..`);
  const body = await httpGet(port, `/api/runs/${RUN}/steps/plan/1`) as {
    step: { plan_outputs: { plan_hash: string } };
  };
  expect(body.step.plan_outputs.plan_hash).toBe(hash);
  expect(hash).toHaveLength(64);
});

test('a current approval shows approved, the approver, the client and the time', async () => {
  await openPlan();
  expect(await see('step-detail.outputs.approval')).toBe('approved');
  expect(text('step-detail.outputs.approval.meta')).toBe('operator · cli · 11:04:02');
});

test('an approved plan that is not built yet names the next command', async () => {
  await openPlan({ status: 'awaiting_approval' });
  expect(await see('step-detail.outputs.approval')).toBe('approved · next: factory run FE-123');
});

test('a plan with no approval row shows awaiting approval', async () => {
  await openPlan({ approval: 'none', status: 'awaiting_approval' });
  expect(await see('step-detail.outputs.approval')).toBe('awaiting approval');
});

test('an approval hash that differs shows plan changed and both hashes', async () => {
  const { hash } = await openPlan({ approval: 'changed' });
  expect(await see('step-detail.outputs.approval')).toBe('plan changed since approval');
  expect(text('step-detail.outputs.approval.meta')).toBe(
    `approved sha256 aaaaaaaa.. · plan.md now sha256 ${hash.slice(0, 8)}..`,
  );
});

test('a plan step does not show the diff line or the review problems', async () => {
  await openPlan();
  await see('step-detail.outputs.approval');
  expect(screen.queryByTestId('step-detail.diff')).toBeNull();
  expect(screen.queryByTestId('step-detail.review.finding.1.text')).toBeNull();
});

test('the plan card says per-test verification is on', async () => {
  await openPlan();
  expect(await see('step-detail.outputs.per-test')).toBe('per-test verification: on');
});

test('the plan card says per-test verification is off', async () => {
  await openPlan({ report: false });
  expect(await see('step-detail.outputs.per-test')).toBe('per-test verification: off (no test report configured)');
});

test('a plan step with no plan.md shows plan.md in place of the counts', async () => {
  await openPlan({ plan: false, approval: 'none' });
  expect(await see('step-detail.outputs.gap')).toBe('plan.md');
  expect(screen.queryByTestId('step-detail.outputs.count')).toBeNull();
  expect(screen.queryByTestId('step-detail.outputs.hash')).toBeNull();
});

async function showBuildAt(path: string, attempts: readonly number[]): Promise<void> {
  const sb = home();
  createRunFolder({ env: sb.env, repo: REPO, ticket: TICKET });
  writeRunFile(sb, 'runs/run-1/prompts/build.md', 'Write the list view.');
  writeRunFile(sb, 'runs/run-1/prompts/build-2.md', 'Write the list again.');
  const log = openLog(sb);
  insertRun(log);
  for (const attempt of attempts) {
    log.upsertStep({
      run_id: RUN,
      step: 'build',
      attempt,
      role: 'builder',
      status: 'done',
      started_at: '2026-12-01T00:01:00.000Z',
      ended_at: '2026-12-01T00:02:00.000Z',
    });
  }
  log.close();
  const port = await start(createFakeProcessTable());
  await show(path, port);
}

test('an omitted attempt shows the later prompt', async () => {
  await showBuildAt(`/runs/${RUN}/steps/build`, [2, 1]);
  expect(window.location.pathname).toBe(`/runs/${RUN}/steps/build`);
  expect(await see('step-detail.prompt.body')).toBe('Write the list again.');
  expect(text('step-detail.request.role')).toBe('builder');
});

test('an explicit attempt stays on that attempt when a later one exists', async () => {
  await showBuildAt(`/runs/${RUN}/steps/build/1`, [2, 1]);
  expect(window.location.pathname).toBe(`/runs/${RUN}/steps/build/1`);
  expect(await see('step-detail.prompt.body')).toBe('Write the list view.');
});

test('an omitted attempt of the only attempt shows that prompt', async () => {
  await showBuildAt(`/runs/${RUN}/steps/build`, [1]);
  expect(window.location.pathname).toBe(`/runs/${RUN}/steps/build`);
  expect(await see('step-detail.prompt.body')).toBe('Write the list view.');
});

test('an omitted attempt of an unknown step is step not found', async () => {
  await showBuildAt(`/runs/${RUN}/steps/other`, [1]);
  expect(window.location.pathname).toBe(`/runs/${RUN}/steps/other`);
  expect(await see('step-detail.empty')).toBe('step not found');
});

test('an omitted attempt of an unknown run is run not found', async () => {
  home();
  const port = await start(createFakeProcessTable());
  await show('/runs/missing/steps/build', port);
  expect(window.location.pathname).toBe('/runs/missing/steps/build');
  expect(await see('step-detail.empty')).toBe('run not found');
});

type StepStatus = 'pending' | 'running' | 'done' | 'failed';

interface ExtraStep {
  step: string;
  attempt: number;
  status: StepStatus;
  started_at: string;
  ended_at?: string;
  exit_reason?: string;
}

type CaseEvent =
  | {
    type: 'write_scope';
    started_at: string;
    step: string;
    attempt: number;
    payload: { changes: Array<{ path: string; kind: 'added' | 'modified' | 'deleted' }>; restored: string[] };
  }
  | { type: 'run_stop'; started_at: string; status: NonNullable<RunInput['status']>; payload: { next: string; spentUsd?: number } }
  | { type: 'killed'; started_at: string; payload: { processes: [] } };

async function openCase(options: {
  step?: string;
  attempt?: number;
  runStatus?: NonNullable<RunInput['status']>;
  stepStatus?: StepStatus;
  exitReason?: string;
  startedAt?: string;
  endedAt?: string;
  role?: string;
  files?: Readonly<Record<string, string>>;
  plan?: boolean;
  review?: string;
  corruptStart?: boolean;
  corruptScope?: boolean;
  extraSteps?: ExtraStep[];
  events?: CaseEvent[];
  frozen?: Array<Array<{ path: string; sha256: string }>>;
} = {}): Promise<number> {
  const step = options.step ?? 'build';
  const attempt = options.attempt ?? 1;
  const sb = home();
  createRunFolder({ env: sb.env, repo: REPO, ticket: TICKET });
  for (const [name, body] of Object.entries(options.files ?? {})) writeRunFile(sb, name, body);
  if (options.plan === true) {
    writeRunFile(sb, 'context/pack.json', `${JSON.stringify({
      criteria: [{ ac: 1, text: 'Show the list' }],
      protected_globs: [],
    })}\n`);
    writeRunFile(sb, 'plan.md', [
      '---',
      'allowed_paths:',
      '  - src/list.ts',
      'deny_paths: []',
      'ac_checks:',
      '  - ac: 1',
      '    test: test/list.test.ts::shows the list',
      'open_questions: []',
      '---',
      '',
      'Build the list.',
      '',
    ].join('\n'));
  }
  const log = openLog(sb);
  insertRun(log, { status: options.runStatus ?? 'passed' });
  const mainStep: {
    run_id: string;
    step: string;
    attempt: number;
    role: string;
    status: StepStatus;
    started_at: string;
    exit_reason?: string;
    ended_at?: string;
  } = {
    run_id: RUN,
    step,
    attempt,
    role: options.role ?? 'builder',
    status: options.stepStatus ?? 'done',
    started_at: options.startedAt ?? START,
  };
  if (options.exitReason !== undefined) mainStep.exit_reason = options.exitReason;
  if (options.endedAt !== undefined) mainStep.ended_at = options.endedAt;
  log.upsertStep(mainStep);
  for (const extra of options.extraSteps ?? []) {
    const extraStep: typeof mainStep = {
      run_id: RUN,
      step: extra.step,
      attempt: extra.attempt,
      role: 'builder',
      status: extra.status,
      started_at: extra.started_at,
    };
    if (extra.ended_at !== undefined) extraStep.ended_at = extra.ended_at;
    if (extra.exit_reason !== undefined) extraStep.exit_reason = extra.exit_reason;
    log.upsertStep(extraStep);
  }
  if (options.review !== undefined) {
    log.upsertStep({ run_id: RUN, step: 'review-1', attempt: 1, role: 'reviewer', status: 'done', started_at: '2026-12-01T11:18:30.000Z', ended_at: '2026-12-01T11:19:00.000Z' });
    log.appendEvent({
      run_id: RUN,
      step: 'review-1',
      attempt: 1,
      type: 'review',
      started_at: '2026-12-01T11:19:00.000Z',
      status: 'failed',
      payload: { verdict: 'changes_requested', outcome: 'changes_requested', problems: [], findings: [{ severity: 'blocking', text: options.review }] },
    });
  }
  for (const event of options.events ?? []) {
    if (event.type === 'write_scope') {
      log.appendEvent({
        run_id: RUN,
        type: 'write_scope',
        step: event.step,
        attempt: event.attempt,
        started_at: event.started_at,
        payload: event.payload,
      });
    } else if (event.type === 'run_stop') {
      log.appendEvent({
        run_id: RUN,
        type: 'run_stop',
        status: event.status,
        started_at: event.started_at,
        payload: event.payload,
      });
    } else {
      log.appendEvent({
        run_id: RUN,
        type: 'killed',
        status: 'killed',
        started_at: event.started_at,
        payload: event.payload,
      });
    }
  }
  for (const files of options.frozen ?? []) {
    log.appendEvent({
      run_id: RUN,
      type: 'frozen_tests',
      started_at: '2026-12-01T11:19:30.000Z',
      status: 'ok',
      payload: { files },
    });
  }
  log.close();
  if (options.corruptStart === true || options.corruptScope === true) {
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
    const db = new DatabaseSync(sb.dbPath);
    if (options.corruptStart === true) {
      db.prepare('UPDATE steps SET started_at = ? WHERE run_id = ? AND step = ? AND attempt = ?').run('not-a-time', RUN, step, attempt);
    }
    if (options.corruptScope === true) {
      // shortcut: events_no_update refuses UPDATE, so the bad payload is inserted, same as a review row.
      db.prepare(
        'INSERT INTO events (run_id, step, attempt, type, started_at, payload_json) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(RUN, step, attempt, 'write_scope', '2026-12-01T11:19:30.000Z', '{');
    }
    db.close();
  }
  return start(createFakeProcessTable());
}

function outputsOf(body: unknown): { state: string | null; pending: string[]; next_command: string | null; run_status: string | null; exit_reason: string | null; diff: string | null } {
  const step = (body as { step: { diff: string | null; outputs?: { state: string | null; pending: string[]; next_command: string | null; run_status: string | null; exit_reason: string | null } } }).step;
  return {
    state: step.outputs?.state ?? null,
    pending: step.outputs?.pending ?? [],
    next_command: step.outputs?.next_command ?? null,
    run_status: step.outputs?.run_status ?? null,
    exit_reason: step.outputs?.exit_reason ?? null,
    diff: step.diff,
  };
}

function runRow(body: unknown, step: string, attempt: number): { status: string | null; stepStatus: string | null; startedAt: string | null; exitReason: string | null } {
  const run = (body as { run: { status: string | null; steps: Array<{ step: string | null; attempt: number | null; status: string | null; started_at: string | null; exit_reason: string | null }> } }).run;
  const row = run.steps.find((item) => item.step === step && item.attempt === attempt);
  return { status: run.status, stepStatus: row?.status ?? null, startedAt: row?.started_at ?? null, exitReason: row?.exit_reason ?? null };
}

function absent(...ids: string[]): void {
  for (const id of ids) expect(screen.queryByTestId(id)).toBeNull();
}

const DIFF_FILE = { 'evidence/diff.patch': `${GIT}\n` };

test('a running build shows outputs pending and hides the diff', async () => {
  const port = await openCase({
    runStatus: 'building',
    stepStatus: 'running',
    startedAt: START,
    files: { 'runs/run-1/prompts/build.md': 'Write the list view.', ...DIFF_FILE },
    review: 'The list is empty.',
  });
  const stepBody = outputsOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  const runBody = runRow(await httpGet(port, `/api/runs/${RUN}`), 'build', 1);
  expect(stepBody.state).toBe('running');
  expect(stepBody.pending).toEqual(['DIFF', 'SUMMARY']);
  expect(stepBody.next_command).toBeNull();
  expect(stepBody.diff).toBe(GIT);
  expect(runBody).toEqual({ status: 'building', stepStatus: 'running', startedAt: START, exitReason: null });
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.pending')).toBe('outputs pending');
  expect(text('step-detail.outputs.since')).toBe('running since 11:18:43');
  expect(text('step-detail.rail.started')).toBe('11:18:43');
  expect(text('step-detail.rail.ended')).toBe(DASH);
  expect(text('step-detail.outputs.note')).toBe('evidence/diff.patch');
  expect(text('step-detail.outputs.pending.diff')).toBe('pending');
  expect(text('step-detail.outputs.pending.summary')).toBe('pending');
  absent('step-detail.diff', 'step-detail.review.gap', 'step-detail.review.finding.1.text', 'step-detail.outputs.count');
});

const USAGE = {
  cost: DASH,
  detail: null,
  reported_usd: 0,
  estimated_usd: 0,
  input_tokens: null,
  output_tokens: null,
  cache_read_tokens: null,
  cache_write_tokens: null,
  reasoning_tokens: null,
  context_used: null,
  context_window: null,
};

function pollRun(stepStatus: 'running' | 'done') {
  return {
    schema_version: 1,
    run: {
      run_id: RUN,
      ticket: TICKET,
      repo: REPO,
      flow: 'A',
      status: 'building',
      tier: null,
      base_commit: null,
      config_hash: null,
      summary: null,
      started_at: DAY_BEFORE,
      ended_at: null,
      duration: '0s',
      approval_wait: null,
      approval_from: null,
      approved_line: null,
      approval_ended_at: null,
      pr: null,
      fix_loops: { count: 0, cap: null },
      totals: USAGE,
      steps: [{
        step: 'build',
        attempt: 1,
        role: 'builder',
        model: null,
        purpose: null,
        exit_reason: null,
        status: stepStatus,
        started_at: START,
        ended_at: null,
        usage: USAGE,
      }],
      marks: [],
      approvals: [],
      gaps: [],
      processes: [],
      worktree: null,
      app_run: null,
    },
  };
}

function pollStep(running: boolean) {
  return {
    schema_version: 1,
    step: {
      prompt: null,
      diff: GIT,
      plan: [],
      review: [],
      gaps: [],
      plan_outputs: null,
      outputs: running
        ? { state: 'running', run_status: null, exit_reason: null, next_command: null, pending: ['DIFF', 'SUMMARY'] }
        : { state: null, run_status: null, exit_reason: null, next_command: null, pending: [] },
    },
  };
}

function usePollClock(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  notifyManager.setScheduler((callback) => {
    act(() => {
      callback();
    });
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    if (ms > 0) vi.advanceTimersByTime(ms);
    await vi.advanceTimersByTimeAsync(0);
  });
}

test('a running build that finishes replaces the pending card with the diff', async () => {
  usePollClock();
  let phase: 'running' | 'done' = 'running';
  const msw = setupServer(
    mockHttp.get('/api/server', () => HttpResponse.json({
      schema_version: 1,
      server: { host: '127.0.0.1', port: 4317, factory_version: '0.1.0', db_schema_version: 1, poll_interval_ms: 1000 },
    })),
    mockHttp.get('/api/runs/:runId/steps/:step/:attempt', () => HttpResponse.json(pollStep(phase === 'running'))),
    mockHttp.get('/api/runs/:runId', () => HttpResponse.json(pollRun(phase))),
  );
  msw.listen({ onUnhandledFrame: 'error' });
  try {
    openAt(`/runs/${RUN}/steps/build/1`);
    await advance(0);
    expect(text('step-detail.outputs.pending')).toBe('outputs pending');
    phase = 'done';
    await advance(1000);
    expect(text('step-detail.diff')).toBe(GIT);
    expect(screen.queryByTestId('step-detail.outputs.pending')).toBeNull();
  } finally {
    msw.close();
  }
});

test('a stopped build shows needs_human and why in words', async () => {
  const port = await openCase({
    runStatus: 'needs_human',
    stepStatus: 'failed',
    exitReason: 'exit_nonzero',
    startedAt: START,
    endedAt: '2026-12-01T11:20:00.000Z',
    files: DIFF_FILE,
  });
  const stepBody = outputsOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  const runBody = runRow(await httpGet(port, `/api/runs/${RUN}`), 'build', 1);
  expect(stepBody.state).toBe('stopped');
  expect(stepBody.run_status).toBe('needs_human');
  expect(stepBody.exit_reason).toBe('exit_nonzero');
  expect(stepBody.next_command).toBeNull();
  expect(stepBody.pending).toEqual([]);
  expect(runBody.status).toBe('needs_human');
  expect(runBody.stepStatus).toBe('failed');
  expect(runBody.exitReason).toBe('exit_nonzero');
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.stopped')).toBe('STOPPED \u00b7 NO OUTPUTS');
  expect(text('step-detail.outputs.run-status')).toBe('needs_human');
  expect(text('step-detail.outputs.exit-reason')).toBe('exit nonzero');
  expect(text('step-detail.request.exit')).toBe('exit nonzero');
  expect(text('step-detail.outputs.next-command')).toBe(DASH);
  expect(text('step-detail.outputs.note')).toBe('no outputs');
  absent('step-detail.diff', 'step-detail.outputs.pending');
});

test('a stopped build shows the stored run_stop sentence', async () => {
  const port = await openCase({
    runStatus: 'needs_human',
    stepStatus: 'failed',
    exitReason: 'exit_nonzero',
    startedAt: START,
    endedAt: '2026-12-01T11:20:00.000Z',
    files: DIFF_FILE,
    events: [{
      type: 'run_stop',
      started_at: '2026-12-01T11:20:01.000Z',
      status: 'needs_human',
      payload: { next: 'factory resume FE-123' },
    }],
  });
  const stepBody = outputsOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  expect(stepBody.next_command).toBe('factory resume FE-123');
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.next-command')).toBe('factory resume FE-123');
});

test('a done build with an empty write_scope shows no changes', async () => {
  const port = await openCase({
    runStatus: 'passed',
    stepStatus: 'done',
    startedAt: START,
    endedAt: '2026-12-01T11:20:00.000Z',
    files: DIFF_FILE,
    events: [{
      type: 'write_scope',
      started_at: '2026-12-01T11:19:00.000Z',
      step: 'build',
      attempt: 1,
      payload: { changes: [], restored: [] },
    }],
  });
  const stepBody = outputsOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  expect(stepBody.state).toBe('no_changes');
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.delta')).toBe('+0\u22120');
  expect(text('step-detail.outputs.no-changes')).toBe('no changes in this step');
  expect(text('step-detail.outputs.note')).toBe('evidence/diff.patch');
  absent('step-detail.diff', 'step-detail.review.gap', 'step-detail.outputs.pending');
});

test('a done build with two write_scope paths does not say no changes', async () => {
  const port = await openCase({
    runStatus: 'passed',
    stepStatus: 'done',
    startedAt: START,
    endedAt: '2026-12-01T11:20:00.000Z',
    files: DIFF_FILE,
    events: [{
      type: 'write_scope',
      started_at: '2026-12-01T11:19:00.000Z',
      step: 'build',
      attempt: 1,
      payload: {
        changes: [
          { path: 'src/list.ts', kind: 'modified' },
          { path: 'src/item.ts', kind: 'modified' },
        ],
        restored: [],
      },
    }],
  });
  const stepBody = outputsOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  expect(stepBody.state).toBeNull();
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.kind.src/list.ts')).toBe('modified');
  expect(text('step-detail.outputs.kind.src/item.ts')).toBe('modified');
  expect(screen.queryByTestId('step-detail.diff')).toBeNull();
  absent('step-detail.outputs.no-changes', 'step-detail.outputs.delta');
});

test('a running plan step shows outputs pending and not the plan card', async () => {
  const port = await openCase({
    step: 'plan',
    runStatus: 'planning',
    stepStatus: 'running',
    startedAt: START,
    role: 'planner',
    plan: true,
  });
  const stepBody = outputsOf(await httpGet(port, `/api/runs/${RUN}/steps/plan/1`));
  expect(stepBody.state).toBe('running');
  expect(stepBody.pending).toEqual(['ACs', 'Plan hash', 'Approval']);
  await show(`/runs/${RUN}/steps/plan/1`, port);
  expect(await see('step-detail.outputs.pending')).toBe('outputs pending');
  expect(text('step-detail.outputs.since')).toBe('running since 11:18:43');
  expect(text('step-detail.outputs.note')).toBe('evidence/diff.patch');
  expect(text('step-detail.outputs.pending.acs')).toBe('pending');
  expect(text('step-detail.outputs.pending.plan-hash')).toBe('pending');
  expect(text('step-detail.outputs.pending.approval')).toBe('pending');
  absent(
    'step-detail.outputs.count',
    'step-detail.outputs.split',
    'step-detail.outputs.hash',
    'step-detail.outputs.approval',
    'step-detail.outputs.per-test',
    'step-detail.outputs.gap',
    'step-detail.diff',
  );
});

test('localClock converts the stored UTC instant into the injected zone', () => {
  expect(stepClock.localClock('2026-12-01T11:18:43.000Z', 'Europe/Warsaw')).toBe('12:18:43');
  expect(stepClock.localClock('not-a-time', 'UTC')).toBe(DASH);
  expect(stepClock.localClock(null, 'UTC')).toBe(DASH);
});

test('a running build with an unparsable start shows a dash', async () => {
  const port = await openCase({
    runStatus: 'building',
    stepStatus: 'running',
    startedAt: START,
    files: DIFF_FILE,
    corruptStart: true,
  });
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.since')).toBe(`running since ${DASH}`);
  expect(text('step-detail.rail.started')).toBe(DASH);
});

test('a running review step shows verdict and findings pending', async () => {
  const port = await openCase({
    step: 'review-1',
    runStatus: 'reviewing',
    stepStatus: 'running',
    startedAt: START,
    role: 'reviewer',
    files: DIFF_FILE,
  });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.outputs.pending.verdict')).toBe('pending');
  expect(text('step-detail.outputs.pending.findings')).toBe('pending');
  absent('step-detail.diff', 'step-detail.outputs.pending.diff');
});

test('a running write_tests step shows tests pending', async () => {
  const port = await openCase({
    step: 'write_tests',
    runStatus: 'building',
    stepStatus: 'running',
    startedAt: START,
  });
  await show(`/runs/${RUN}/steps/write_tests/1`, port);
  expect(await see('step-detail.outputs.pending.tests')).toBe('pending');
});

test('a running verify-fix step shows diff and summary pending', async () => {
  const port = await openCase({
    step: 'verify-fix-1',
    runStatus: 'verifying',
    stepStatus: 'running',
    startedAt: START,
  });
  await show(`/runs/${RUN}/steps/verify-fix-1/1`, port);
  expect(await see('step-detail.outputs.pending.diff')).toBe('pending');
  expect(text('step-detail.outputs.pending.summary')).toBe('pending');
});

test('a failed first attempt keeps its own run_stop after a later attempt starts', async () => {
  const port = await openCase({
    runStatus: 'building',
    stepStatus: 'failed',
    exitReason: 'exit_nonzero',
    startedAt: '2026-12-01T11:00:00.000Z',
    endedAt: '2026-12-01T11:05:00.000Z',
    extraSteps: [{ step: 'build', attempt: 2, status: 'running', started_at: '2026-12-01T11:08:00.000Z' }],
    events: [
      {
        type: 'run_stop',
        started_at: '2026-12-01T11:06:00.000Z',
        status: 'needs_human',
        payload: { next: 'factory resume FE-123' },
      },
      {
        type: 'run_stop',
        started_at: '2026-12-01T11:07:00.000Z',
        status: 'needs_human',
        payload: { next: 'factory status FE-123' },
      },
    ],
  });
  const first = outputsOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  const second = outputsOf(await httpGet(port, `/api/runs/${RUN}/steps/build/2`));
  expect(first.next_command).toBe('factory resume FE-123');
  expect(second.state).toBe('running');
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.next-command')).toBe('factory resume FE-123');
  absent('step-detail.outputs.pending');
});

test('a killed step shows killed', async () => {
  const port = await openCase({
    runStatus: 'killed',
    stepStatus: 'failed',
    exitReason: 'killed',
    startedAt: START,
    endedAt: '2026-12-01T11:20:00.000Z',
    events: [{ type: 'killed', started_at: '2026-12-01T11:20:00.000Z', payload: { processes: [] } }],
  });
  const stepBody = outputsOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  expect(stepBody.state).toBe('stopped');
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.run-status')).toBe('killed');
  expect(text('step-detail.outputs.exit-reason')).toBe('killed');
  expect(text('step-detail.outputs.next-command')).toBe(DASH);
  absent('step-detail.outputs.pending');
});

test('a leftover running step on a killed run still shows the stopped card', async () => {
  const port = await openCase({
    runStatus: 'killed',
    stepStatus: 'running',
    startedAt: START,
  });
  const stepBody = outputsOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  expect(stepBody.state).toBe('stopped');
  expect(stepBody.exit_reason).toBeNull();
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.run-status')).toBe('killed');
  expect(text('step-detail.outputs.exit-reason')).toBe(DASH);
  expect(text('step-detail.outputs.next-command')).toBe(DASH);
});

test('a done build with changes stays off the stopped card when the run stopped as budget', async () => {
  const port = await openCase({
    runStatus: 'budget',
    stepStatus: 'done',
    startedAt: START,
    endedAt: '2026-12-01T11:20:00.000Z',
    files: DIFF_FILE,
    events: [
      {
        type: 'write_scope',
        started_at: '2026-12-01T11:19:00.000Z',
        step: 'build',
        attempt: 1,
        payload: {
          changes: [
            { path: 'src/list.ts', kind: 'modified' },
            { path: 'src/item.ts', kind: 'modified' },
          ],
          restored: [],
        },
      },
      {
        type: 'run_stop',
        started_at: '2026-12-01T11:21:00.000Z',
        status: 'budget',
        payload: { next: 'The run spent $6.00 of the $5.00 cap.', spentUsd: 6 },
      },
    ],
  });
  const stepBody = outputsOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  expect(stepBody.state).toBeNull();
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.kind.src/list.ts')).toBe('modified');
  expect(text('step-detail.outputs.kind.src/item.ts')).toBe('modified');
  expect(screen.queryByTestId('step-detail.diff')).toBeNull();
  absent('step-detail.outputs.stopped', 'step-detail.outputs.no-changes');
});

const FRAME = [
  { severity: 'blocking' as const, file: 'src/list.ts', line: 42, text: 'The confirmation dialog does not close when Escape is pressed.' },
  { severity: 'blocking' as const, file: 'src/routes/todos.tsx', line: 118, text: 'Deleting an item leaves its row in the list until reload.' },
  { severity: 'minor' as const, file: 'src/hooks/useFilter.ts', line: 18, text: 'The filter param is read twice per render.' },
];

interface FindingSeed {
  severity?: 'blocking' | 'minor';
  text: string;
  file?: string;
  line?: number;
}

interface ReviewEventSeed {
  outcome: 'approve' | 'changes_requested';
  verdict?: 'approve' | 'changes_requested';
  problems?: string[];
  /** Omitted key when absent. An empty array is stored. */
  findings?: FindingSeed[];
  step: string | null;
  attempt: number | null;
  checks?: Array<{ item: string; ok: boolean; note?: string }>;
  raw?: string;
}

function reviewPayload(event: ReviewEventSeed): string {
  if (event.raw !== undefined) return event.raw;
  const body: {
    verdict: 'approve' | 'changes_requested';
    outcome: 'approve' | 'changes_requested';
    problems: string[];
    findings?: Array<{ severity?: 'blocking' | 'minor'; text: string; file?: string; line?: number }>;
  } = {
    verdict: event.verdict ?? event.outcome,
    outcome: event.outcome,
    problems: event.problems ?? [],
  };
  if (event.findings !== undefined) {
    body.findings = event.findings.map((finding) => {
      const stored: { severity?: 'blocking' | 'minor'; text: string; file?: string; line?: number } = {
        text: finding.text,
      };
      if (finding.severity !== undefined) stored.severity = finding.severity;
      if (finding.file !== undefined) stored.file = finding.file;
      if (finding.line !== undefined) stored.line = finding.line;
      return stored;
    });
  }
  return JSON.stringify(body);
}

interface ReviewOutputsBody {
  gap: string | null;
  outcome: string | null;
  findings: Array<{ severity: string | null; text: string; file: string | null; line: number | null }> | null;
  criteria: Array<{ ac: number; status: string }>;
  fix_step: string | null;
  fix_attempt: number | null;
}

function reviewOutputsOf(body: unknown): ReviewOutputsBody {
  return (body as { step: { review_outputs: ReviewOutputsBody } }).step.review_outputs;
}

async function openReview(options: {
  events: ReviewEventSeed[];
  steps?: Array<{ step: string; attempt: number }>;
  files?: Readonly<Record<string, string>>;
  plan?: boolean;
}): Promise<number> {
  const sb = home();
  createRunFolder({ env: sb.env, repo: REPO, ticket: TICKET });
  for (const [name, body] of Object.entries(options.files ?? {})) writeRunFile(sb, name, body);
  if (options.plan === true) {
    writeRunFile(sb, 'plan.md', PLAN);
    writeRunFile(sb, 'context/pack.json', packBody(true));
  }
  const log = openLog(sb);
  insertRun(log);
  const named = new Map<string, number>();
  named.set('build', 1);
  for (const event of options.events) {
    if (event.step !== null) named.set(event.step, event.attempt ?? 1);
  }
  for (const extra of options.steps ?? []) named.set(extra.step, extra.attempt);
  if (options.plan === true) named.set('plan', 1);
  for (const [step, attempt] of named) {
    const role = step === 'plan' ? 'planner' : step.startsWith('review-') && !step.startsWith('review-fix-') ? 'reviewer' : 'builder';
    log.upsertStep({
      run_id: RUN,
      step,
      attempt,
      role,
      status: 'done',
      started_at: START,
      ended_at: '2026-12-01T11:19:00.000Z',
    });
  }
  log.close();
  // The events table refuses UPDATE, so the fixture inserts the stored review row.
  const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
  const db = new DatabaseSync(sb.dbPath);
  const insertEvent = db.prepare(
    'INSERT INTO events (run_id, step, attempt, type, started_at, status, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const insertCheck = db.prepare(
    'INSERT INTO check_rows (event_id, gate, item, ok, note) VALUES (?, ?, ?, ?, ?)',
  );
  options.events.forEach((event, index) => {
    const inserted = insertEvent.run(
      RUN,
      event.step,
      event.attempt,
      'review',
      `2026-12-01T11:2${index}:00.000Z`,
      event.outcome === 'approve' ? 'ok' : 'failed',
      reviewPayload(event),
    );
    const eventId = Number(inserted.lastInsertRowid);
    for (const check of event.checks ?? []) {
      insertCheck.run(eventId, 'review', check.item, check.ok ? 1 : 0, check.note ?? null);
    }
  });
  db.close();
  return start(createFakeProcessTable());
}

const CHANGES: ReviewEventSeed = {
  outcome: 'changes_requested',
  step: 'review-1',
  attempt: 1,
  findings: FRAME,
};

test('a changes_requested review shows the outcome, the count and three severities', async () => {
  const port = await openReview({ events: [CHANGES] });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.outputs.outcome')).toBe('changes_requested');
  expect(text('step-detail.outputs.count')).toBe('3 findings in this review step · no diff');
  expect(text('step-detail.outputs.note')).toBe('review event · review.md');
  expect(text('step-detail.outputs.scope')).toBe('findings of this review step only · nothing carried over from other steps');
  expect(text('step-detail.outputs.finding.1.severity')).toBe('blocking');
  expect(text('step-detail.outputs.finding.2.severity')).toBe('blocking');
  expect(text('step-detail.outputs.finding.3.severity')).toBe('minor');
  const outputs = reviewOutputsOf(await httpGet(port, `/api/runs/${RUN}/steps/review-1/1`));
  expect(outputs.outcome).toBe('changes_requested');
  expect(outputs.findings).toHaveLength(3);
});

test('a review row shows the finding text and the file and line', async () => {
  const port = await openReview({ events: [CHANGES] });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.outputs.finding.1.text')).toBe('The confirmation dialog does not close when Escape is pressed.');
  expect(text('step-detail.outputs.finding.1.place')).toBe('src/list.ts:42');
  expect(text('step-detail.outputs.finding.2.text')).toBe('Deleting an item leaves its row in the list until reload.');
  expect(text('step-detail.outputs.finding.2.place')).toBe('src/routes/todos.tsx:118');
  expect(text('step-detail.outputs.finding.3.text')).toBe('The filter param is read twice per render.');
  expect(text('step-detail.outputs.finding.3.place')).toBe('src/hooks/useFilter.ts:18');
});

test('review-1 shows only its own findings when review-2 differs', async () => {
  const port = await openReview({
    events: [
      CHANGES,
      {
        outcome: 'changes_requested',
        step: 'review-2',
        attempt: 1,
        findings: [{ severity: 'minor', file: 'src/app.ts', line: 4, text: 'The second review found something else.' }],
      },
    ],
  });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.outputs.finding.1.text')).toBe('The confirmation dialog does not close when Escape is pressed.');
  expect(text('step-detail.outputs.finding.2.text')).toBe('Deleting an item leaves its row in the list until reload.');
  expect(text('step-detail.outputs.finding.3.text')).toBe('The filter param is read twice per render.');
  expect(screen.queryByTestId('step-detail.outputs.finding.4.severity')).toBeNull();
  expect(screen.queryByText('The second review found something else.')).toBeNull();
  expect(reviewOutputsOf(await httpGet(port, `/api/runs/${RUN}/steps/review-1/1`)).findings).toHaveLength(3);
  const second = reviewOutputsOf(await httpGet(port, `/api/runs/${RUN}/steps/review-2/1`));
  expect(second.findings).toHaveLength(1);
  expect(second.findings?.[0]?.text).toBe('The second review found something else.');
});

test('build and each review fix step show the findings of their own review', async () => {
  const port = await openReview({
    events: [
      { ...CHANGES, problems: ['The verdict contradicts itself.'] },
      { outcome: 'changes_requested', step: 'review-2', attempt: 1, findings: [{ severity: 'minor', file: 'src/app.ts', line: 4, text: 'The second review found something else.' }] },
      { outcome: 'approve', step: 'review-3', attempt: 1, findings: [] },
    ],
    steps: [{ step: 'review-fix-1', attempt: 1 }, { step: 'review-fix-2', attempt: 1 }],
  });
  const findingsOf = async (step: string) =>
    (await httpGet(port, `/api/runs/${RUN}/steps/${step}/1`) as { step: { review: { text: string }[] | null } }).step.review?.map((finding) => finding.text);
  const first = FRAME.map((finding) => finding.text);
  expect(await findingsOf('build')).toEqual(first);
  expect(await findingsOf('review-fix-1')).toEqual(first);
  expect(await findingsOf('review-fix-2')).toEqual(['The second review found something else.']);

  await show(`/runs/${RUN}/steps/review-fix-2/1`, port);
  expect(await see('step-detail.review.finding.1.severity')).toBe('minor');
  expect(text('step-detail.review.finding.1.text')).toBe('The second review found something else.');
  expect(text('step-detail.review.finding.1.place')).toBe('src/app.ts:4');
  absent('step-detail.review.gap');
});

test.each([
  ['none', 'after an approving review without findings', { outcome: 'approve', step: 'review-1', attempt: 1, findings: [] }],
  ['not recorded', 'when the review stored no findings', { outcome: 'changes_requested', step: 'review-1', attempt: 1 }],
] satisfies [string, string, ReviewEventSeed][])('a build step says findings %s %s', async (words, _when, event) => {
  await show(`/runs/${RUN}/steps/build/1`, await openReview({ events: [event] }));
  expect(await see('step-detail.review.gap')).toBe(words);
});

test('review-1 links FIX STEP to review-fix-1', async () => {
  const port = await openReview({
    events: [CHANGES],
    steps: [{ step: 'review-fix-1', attempt: 1 }],
  });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.outputs.fix')).toBe('→ review-fix-1');
  expect(screen.getByTestId('step-detail.outputs.fix').getAttribute('href')).toBe('/runs/run-1/steps/review-fix-1/1');
  expect(text('step-detail.outputs.fix.purpose')).toBe('Fix review findings 1 · started after this review');
  const outputs = reviewOutputsOf(await httpGet(port, `/api/runs/${RUN}/steps/review-1/1`));
  expect(outputs.fix_step).toBe('review-fix-1');
  expect(outputs.fix_attempt).toBe(1);
});

test('clicking FIX STEP opens that step in the router', async () => {
  const port = await openReview({
    events: [CHANGES],
    steps: [{ step: 'review-fix-1', attempt: 1 }],
  });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  await see('step-detail.outputs.fix');
  click('step-detail.outputs.fix');
  await waitFor(() => expect(window.location.pathname).toBe(`/runs/${RUN}/steps/review-fix-1/1`));
});

test('an approve review shows approved, findings none and fix step none', async () => {
  const port = await openReview({
    events: [{ outcome: 'approve', step: 'review-1', attempt: 1, findings: [] }],
  });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.outputs.outcome')).toBe('approved');
  expect(text('step-detail.outputs.findings-none')).toBe('findings: none · fix step: none');
  expect(screen.queryByTestId('step-detail.outputs.fix')).toBeNull();
  expect(screen.queryByTestId('step-detail.outputs.count')).toBeNull();
  expect(screen.queryByTestId('step-detail.outputs.finding.1.severity')).toBeNull();
  const outputs = reviewOutputsOf(await httpGet(port, `/api/runs/${RUN}/steps/review-1/1`));
  expect(outputs.outcome).toBe('approve');
  expect(outputs.findings).toEqual([]);
  expect(outputs.fix_step).toBeNull();
  expect(outputs.fix_attempt).toBeNull();
});

test('a review step hides the run diff', async () => {
  const port = await openReview({ events: [CHANGES], files: DIFF_FILE });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  await see('step-detail.outputs.outcome');
  expect(screen.queryByTestId('step-detail.diff')).toBeNull();
  expect(screen.queryByTestId('step-detail.review.finding.1.text')).toBeNull();
  expect(screen.queryByTestId('step-detail.review.gap')).toBeNull();
  cleanup();
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.run-total')).toBe('run total +0 \u22120 in 1 file');
  expect(screen.queryByTestId('step-detail.diff')).toBeNull();
});

test('a review names the criterion that is not met first', async () => {
  const port = await openReview({
    events: [{ ...CHANGES, checks: [{ item: 'ac-1', ok: true }, { item: 'ac-2', ok: false, note: 'unmet' }, { item: 'ac-3', ok: false, note: 'missing' }] }],
    plan: true,
  });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.outputs.criteria')).toBe('CRITERIA \u00b7 1 of 3 met');
  const verdicts = screen.getAllByTestId(/^step-detail\.outputs\.criterion\.\d+$/).map((node) => `${node.dataset.testid}: ${node.textContent}`);
  expect(verdicts).toEqual(['2: unmet', '3: missing', '1: met'].map((line) => `step-detail.outputs.criterion.${line}`));
  expect(text('step-detail.outputs.criterion.1.text')).not.toBe(DASH);
});

test('a finding with no file or line shows the gap line', async () => {
  const port = await openReview({
    events: [{
      outcome: 'changes_requested',
      step: 'review-1',
      attempt: 1,
      findings: [{ severity: 'minor', text: 'No line' }],
    }],
  });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.outputs.finding.1.place')).toBe('not recorded');
  expect(text('step-detail.outputs.finding.1.severity')).toBe('minor');
});

test('a finding with no severity shows the gap line', async () => {
  const port = await openReview({
    events: [{
      outcome: 'changes_requested',
      step: 'review-1',
      attempt: 1,
      findings: [{ text: 'Dialog stays open', file: 'src/todos.ts', line: 19 }],
    }],
  });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.outputs.finding.1.severity')).toBe('not recorded');
  expect(text('step-detail.outputs.finding.1.place')).toBe('src/todos.ts:19');
  expect(reviewOutputsOf(await httpGet(port, `/api/runs/${RUN}/steps/review-1/1`)).findings?.[0]?.severity).toBeNull();
});

test('a review step with no review event shows the empty panel', async () => {
  const port = await openReview({
    events: [],
    steps: [{ step: 'review-1', attempt: 1 }],
  });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.outputs.empty.title')).toBe('No review event yet');
  expect(screen.queryByTestId('step-detail.error')).toBeNull();
  expect(screen.queryByTestId('step-detail.outputs.outcome')).toBeNull();
  expect(reviewOutputsOf(await httpGet(port, `/api/runs/${RUN}/steps/review-1/1`)).gap).toBe('missing');
});

test('a malformed review event shows the empty panel', async () => {
  const port = await openReview({
    events: [{ outcome: 'changes_requested', step: 'review-1', attempt: 1, raw: '{not json' }],
  });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.outputs.empty.title')).toBe('Review event malformed');
  expect(screen.queryByTestId('step-detail.error')).toBeNull();
  expect(reviewOutputsOf(await httpGet(port, `/api/runs/${RUN}/steps/review-1/1`)).gap).toBe('malformed');
});

test('a changes_requested review shows one blocking finding and the fix link', async () => {
  const port = await openReview({
    events: [{
      outcome: 'changes_requested',
      step: 'review-1',
      attempt: 1,
      findings: [{ severity: 'blocking', file: 'src/todos.ts', line: 19, text: 'The list does not drop a deleted item.' }],
    }],
    steps: [{ step: 'review-fix-1', attempt: 1 }],
  });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.outputs.outcome')).toBe('changes_requested');
  expect(text('step-detail.outputs.finding.1.severity')).toBe('blocking');
  expect(text('step-detail.outputs.finding.1.place')).toBe('src/todos.ts:19');
  expect(text('step-detail.outputs.fix')).toBe('→ review-fix-1');
  expect(screen.queryByRole('button', { name: 'approve' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'rerun' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'post' })).toBeNull();
});

test('a legacy review event with no step matches review-1 and says findings not recorded', async () => {
  const port = await openReview({
    events: [{ outcome: 'changes_requested', step: null, attempt: null }],
    steps: [{ step: 'review-1', attempt: 1 }, { step: 'review-2', attempt: 1 }],
  });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.outputs.outcome')).toBe('changes_requested');
  expect(text('step-detail.outputs.findings-missing')).toBe('findings not recorded');
  cleanup();
  await show(`/runs/${RUN}/steps/review-2/1`, port);
  expect(await see('step-detail.outputs.empty.title')).toBe('No review event yet');
  expect(screen.queryByTestId('step-detail.outputs.outcome')).toBeNull();
});

test('an old review event with review.md present still shows findings not recorded', async () => {
  const port = await openReview({
    events: [
      { outcome: 'changes_requested', step: 'review-1', attempt: 1 },
      { outcome: 'changes_requested', step: 'review-2', attempt: 1 },
    ],
    files: { 'review.md': '# Review\n\n## Findings\n\n- [blocking] src/list.ts:42 Dialog stays open\n' },
  });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.outputs.outcome')).toBe('changes_requested');
  expect(text('step-detail.outputs.findings-missing')).toBe('findings not recorded');
  expect(screen.queryByTestId('step-detail.outputs.finding.1.text')).toBeNull();
  expect(screen.queryByText('Dialog stays open')).toBeNull();
  const first = reviewOutputsOf(await httpGet(port, `/api/runs/${RUN}/steps/review-1/1`));
  expect(first?.findings).toBeNull();
  cleanup();
  await show(`/runs/${RUN}/steps/review-2/1`, port);
  expect(await see('step-detail.outputs.outcome')).toBe('changes_requested');
  expect(text('step-detail.outputs.findings-missing')).toBe('findings not recorded');
  expect(screen.queryByTestId('step-detail.outputs.finding.1.text')).toBeNull();
  expect(screen.queryByText('Dialog stays open')).toBeNull();
  const second = reviewOutputsOf(await httpGet(port, `/api/runs/${RUN}/steps/review-2/1`));
  expect(second?.findings).toBeNull();
});

test('a review page keeps criterion rows on the plan slice', async () => {
  const port = await openReview({
    events: [{
      outcome: 'changes_requested',
      step: 'review-1',
      attempt: 1,
      findings: FRAME,
      checks: [
        { item: 'ac-1', ok: true },
        { item: 'ac-2', ok: false, note: 'unmet' },
      ],
    }],
    plan: true,
  });
  await show(`/runs/${RUN}/steps/review-1/1`, port);
  expect(await see('step-detail.plan.1.ac')).toBe('AC-1');
  expect(screen.queryByTestId('step-detail.outputs.criterion.1.ac')).toBeNull();
  expect(screen.queryByTestId('step-detail.outputs.criterion.2.ac')).toBeNull();
  const outputs = reviewOutputsOf(await httpGet(port, `/api/runs/${RUN}/steps/review-1/1`));
  expect(outputs.criteria).toEqual([
    { ac: 1, status: 'met' },
    { ac: 2, status: 'unmet' },
  ]);
});

test('a plan step and a build step do not show the review outcome', async () => {
  const port = await openReview({ events: [CHANGES], plan: true });
  await show(`/runs/${RUN}/steps/plan/1`, port);
  expect(await see('step-detail.outputs.count')).toBe('2 ACs');
  expect(screen.queryByTestId('step-detail.outputs.outcome')).toBeNull();
  cleanup();
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.request.role')).toBe('builder');
  expect(screen.queryByTestId('step-detail.outputs.outcome')).toBeNull();
  expect(screen.queryByTestId('step-detail.outputs.count')).toBeNull();
});

test('a done build lists each write_scope path with its kind', async () => {
  const port = await openCase({
    stepStatus: 'done',
    endedAt: '2026-12-01T11:20:00.000Z',
    files: { 'evidence/diff.patch': 'diff --git a/src/a.ts b/src/a.ts\n' },
    events: [scopeEvent('build', '2026-12-01T11:19:00.000Z', [
      { path: 'src/a.ts', kind: 'modified' },
      { path: 'src/b.ts', kind: 'added' },
    ])],
  });
  const built = builderOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  expect(built.builder_outputs).toEqual({
    changes: [
      { path: 'src/a.ts', kind: 'modified' },
      { path: 'src/b.ts', kind: 'added' },
    ],
    run_total: { files: 1, added: 0, removed: 0 },
  });
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.file.src/a.ts')).toBe('src/a.ts');
  expect(text('step-detail.outputs.kind.src/a.ts')).toBe('modified');
  expect(text('step-detail.outputs.file.src/b.ts')).toBe('src/b.ts');
  expect(text('step-detail.outputs.kind.src/b.ts')).toBe('added');
  expect(text('step-detail.outputs.note')).toBe('evidence/diff.patch');
});

test('a done build shows the run total from the diff', async () => {
  const port = await openCase({
    stepStatus: 'done',
    endedAt: '2026-12-01T11:20:00.000Z',
    files: { 'evidence/diff.patch': fiveFilePatch() },
    events: [scopeEvent('build', '2026-12-01T11:19:00.000Z', [{ path: 'src/a.ts', kind: 'modified' }])],
  });
  const built = builderOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  expect(built.builder_outputs?.run_total).toEqual({ files: 5, added: 156, removed: 41 });
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.run-total')).toBe('run total +156 \u221241 in 5 files');
});

test('a fix-1 page lists only the file that fix-1 changed', async () => {
  const port = await openCase({
    step: 'build',
    stepStatus: 'done',
    endedAt: '2026-12-01T11:20:00.000Z',
    files: DIFF_FILE,
    extraSteps: [{
      step: 'fix-1',
      attempt: 1,
      status: 'done',
      started_at: '2026-12-01T11:21:00.000Z',
      ended_at: '2026-12-01T11:22:00.000Z',
    }],
    events: [
      scopeEvent('build', '2026-12-01T11:19:00.000Z', [
        { path: 'src/a.ts', kind: 'modified' },
        { path: 'src/b.ts', kind: 'added' },
      ]),
      scopeEvent('fix-1', '2026-12-01T11:21:10.000Z', [{ path: 'src/old.ts', kind: 'modified' }]),
      scopeEvent('fix-1', '2026-12-01T11:21:20.000Z', [{ path: 'src/c.ts', kind: 'modified' }]),
    ],
  });
  const fix = builderOf(await httpGet(port, `/api/runs/${RUN}/steps/fix-1/1`));
  expect(fix.builder_outputs?.changes).toEqual([{ path: 'src/c.ts', kind: 'modified' }]);
  const build = builderOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  expect(build.builder_outputs?.changes).toEqual([
    { path: 'src/a.ts', kind: 'modified' },
    { path: 'src/b.ts', kind: 'added' },
  ]);
  await show(`/runs/${RUN}/steps/fix-1/1`, port);
  expect(await see('step-detail.outputs.file.src/c.ts')).toBe('src/c.ts');
  expect(screen.queryByTestId('step-detail.outputs.file.src/a.ts')).toBeNull();
  expect(screen.queryByTestId('step-detail.outputs.file.src/old.ts')).toBeNull();
});

test('a build page with a review event does not show the diff line', async () => {
  const port = await openCase({
    stepStatus: 'done',
    endedAt: '2026-12-01T11:20:00.000Z',
    review: 'The list ignores the query.',
    files: { 'evidence/diff.patch': 'diff --git a/src/list.ts b/src/list.ts\n' },
    events: [scopeEvent('build', '2026-12-01T11:19:00.000Z', [{ path: 'src/list.ts', kind: 'modified' }])],
  });
  const built = builderOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  expect(built.diff).toBe('diff --git a/src/list.ts b/src/list.ts');
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.file.src/list.ts')).toBe('src/list.ts');
  expect(screen.queryByTestId('step-detail.diff')).toBeNull();
  expect(text('step-detail.review.finding.1.text')).toBe('The list ignores the query.');
});

test('a plan step of the same run does not use the builder layout', async () => {
  const port = await openCase({
    step: 'plan',
    role: 'planner',
    stepStatus: 'done',
    endedAt: '2026-12-01T11:20:00.000Z',
    plan: true,
    files: DIFF_FILE,
    extraSteps: [{
      step: 'build',
      attempt: 1,
      status: 'done',
      started_at: '2026-12-01T11:21:00.000Z',
      ended_at: '2026-12-01T11:22:00.000Z',
    }],
    events: [
      scopeEvent('plan', '2026-12-01T11:19:00.000Z', [{ path: 'plan.md', kind: 'added' }]),
      scopeEvent('build', '2026-12-01T11:21:10.000Z', [{ path: 'src/a.ts', kind: 'modified' }]),
    ],
  });
  const plan = builderOf(await httpGet(port, `/api/runs/${RUN}/steps/plan/1`));
  expect(plan.builder_outputs).toBeNull();
  expect(plan.plan_outputs).not.toBeNull();
  await show(`/runs/${RUN}/steps/plan/1`, port);
  expect(await see('step-detail.outputs.note')).toBe('plan.md · approvals');
  expect(screen.queryByTestId('step-detail.outputs.run-total')).toBeNull();
  expect(screen.queryByTestId('step-detail.outputs.file.plan.md')).toBeNull();
  expect(screen.queryByTestId('step-detail.outputs.file.src/a.ts')).toBeNull();
});

test('a deleted write_scope path is listed as deleted', async () => {
  const port = await openCase({
    stepStatus: 'done',
    endedAt: '2026-12-01T11:20:00.000Z',
    files: DIFF_FILE,
    events: [scopeEvent('build', '2026-12-01T11:19:00.000Z', [{ path: 'src/c.ts', kind: 'deleted' }])],
  });
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.kind.src/c.ts')).toBe('deleted');
});

test('a verify-fix and a review-fix list only that attempt\'s files', async () => {
  const port = await openCase({
    step: 'verify-fix-1',
    stepStatus: 'done',
    endedAt: '2026-12-01T11:20:00.000Z',
    files: DIFF_FILE,
    extraSteps: [{
      step: 'review-fix-1',
      attempt: 1,
      status: 'done',
      started_at: '2026-12-01T11:21:00.000Z',
      ended_at: '2026-12-01T11:22:00.000Z',
    }],
    events: [
      scopeEvent('verify-fix-1', '2026-12-01T11:19:00.000Z', [{ path: 'src/a.ts', kind: 'modified' }]),
      scopeEvent('review-fix-1', '2026-12-01T11:21:10.000Z', [{ path: 'src/b.ts', kind: 'added' }]),
    ],
  });
  await show(`/runs/${RUN}/steps/verify-fix-1/1`, port);
  expect(await see('step-detail.outputs.file.src/a.ts')).toBe('src/a.ts');
  expect(screen.queryByTestId('step-detail.outputs.file.src/b.ts')).toBeNull();
  cleanup();
  await show(`/runs/${RUN}/steps/review-fix-1/1`, port);
  expect(await see('step-detail.outputs.file.src/b.ts')).toBe('src/b.ts');
  expect(screen.queryByTestId('step-detail.outputs.file.src/a.ts')).toBeNull();
});

test('a write_repro step lists its files and has a purpose text', async () => {
  const port = await openCase({
    step: 'write_repro',
    stepStatus: 'done',
    endedAt: '2026-12-01T11:20:00.000Z',
    files: DIFF_FILE,
    events: [scopeEvent('write_repro', '2026-12-01T11:19:00.000Z', [{ path: 'test/repro.test.ts', kind: 'added' }])],
  });
  await show(`/runs/${RUN}/steps/write_repro/1`, port);
  expect(await see('step-detail.outputs.file.test/repro.test.ts')).toBe('test/repro.test.ts');
  expect(document.body.textContent).toContain('write_repro \u00b7 Write the reproduction test');
});

test('a done write_tests step does not use the builder card', async () => {
  const port = await openCase({
    step: 'write_tests',
    stepStatus: 'done',
    endedAt: '2026-12-01T11:20:00.000Z',
    files: DIFF_FILE,
    events: [scopeEvent('write_tests', '2026-12-01T11:19:00.000Z', [{ path: 'src/a.ts', kind: 'added' }])],
  });
  const body = await httpGet(port, `/api/runs/${RUN}/steps/write_tests/1`) as {
    step: { builder_outputs: unknown; test_outputs: { frozen: unknown; files: Array<{ path: string; kind: string }> | null } };
  };
  expect(body.step.builder_outputs).toBeNull();
  expect(body.step.test_outputs).toEqual({ frozen: null, files: [{ path: 'src/a.ts', kind: 'added' }] });
  await show(`/runs/${RUN}/steps/write_tests/1`, port);
  expect(await see('step-detail.outputs.frozen.missing')).toBe('frozen list is missing');
  expect(text('step-detail.outputs.file.src/a.ts.kind')).toBe('added');
  absent('step-detail.diff', 'step-detail.outputs.run-total');
});

test('an empty diff.patch counts zero files and zero lines', async () => {
  const port = await openCase({
    stepStatus: 'done',
    endedAt: '2026-12-01T11:20:00.000Z',
    files: { 'evidence/diff.patch': '' },
    events: [scopeEvent('build', '2026-12-01T11:19:00.000Z', [{ path: 'src/a.ts', kind: 'modified' }])],
  });
  const built = builderOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  expect(built.builder_outputs?.run_total).toEqual({ files: 0, added: 0, removed: 0 });
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.run-total')).toBe('run total +0 \u22120 in 0 files');
});

test('a missing diff.patch leaves the run total as a dash', async () => {
  const port = await openCase({
    stepStatus: 'done',
    endedAt: '2026-12-01T11:20:00.000Z',
    events: [scopeEvent('build', '2026-12-01T11:19:00.000Z', [{ path: 'src/a.ts', kind: 'added' }])],
  });
  const built = builderOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  expect(built.builder_outputs?.run_total).toBeNull();
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.run-total')).toBe(`run total ${DASH}`);
  expect(text('step-detail.outputs.file.src/a.ts')).toBe('src/a.ts');
  expect(text('step-detail.outputs.note')).toBe('evidence/diff.patch');
});

test('a write_scope payload that does not parse leaves the file list empty', async () => {
  const port = await openCase({
    stepStatus: 'done',
    endedAt: '2026-12-01T11:20:00.000Z',
    files: DIFF_FILE,
    corruptScope: true,
  });
  const built = builderOf(await httpGet(port, `/api/runs/${RUN}/steps/build/1`));
  expect(built.outputs.state).toBeNull();
  expect(built.builder_outputs).not.toBeNull();
  expect(built.builder_outputs?.changes).toEqual([]);
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.run-total')).toBe('run total +0 \u22120 in 1 file');
  expect(screen.queryByText('could not load step')).toBeNull();
});

const SHA_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SHA_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

test('a done write_tests step lists the current frozen files and the files it changed', async () => {
  const port = await openCase({
    step: 'write_tests',
    role: 'builder',
    runStatus: 'passed',
    stepStatus: 'done',
    startedAt: START,
    endedAt: '2026-12-01T11:20:00.000Z',
    files: DIFF_FILE,
    review: 'The list ignores the query.',
    frozen: [
      [{ path: 'test/old.test.ts', sha256: SHA_A }],
      [
        { path: 'test/a.test.ts', sha256: SHA_A },
        { path: 'test/b.test.ts', sha256: SHA_B },
      ],
    ],
    events: [{
      type: 'write_scope',
      started_at: START,
      step: 'write_tests',
      attempt: 1,
      payload: { changes: [{ path: 'test/a.test.ts', kind: 'added' }], restored: [] },
    }],
  });
  const body = await httpGet(port, `/api/runs/${RUN}/steps/write_tests/1`) as {
    step: { test_outputs: { frozen: Array<{ path: string; sha256: string }> | null; files: Array<{ path: string; kind: string }> | null } };
  };
  expect(body.step.test_outputs.frozen).toEqual([
    { path: 'test/a.test.ts', sha256: SHA_A },
    { path: 'test/b.test.ts', sha256: SHA_B },
  ]);
  expect(body.step.test_outputs.files).toEqual([{ path: 'test/a.test.ts', kind: 'added' }]);
  await show(`/runs/${RUN}/steps/write_tests/1`, port);
  expect(await see('step-detail.outputs.frozen.label')).toBe('current frozen list');
  expect(text('step-detail.outputs.frozen.test/a.test.ts')).toBe('test/a.test.ts');
  expect(text('step-detail.outputs.frozen.test/a.test.ts.sha')).toBe('sha256 aaaaaaaa..');
  expect(text('step-detail.outputs.frozen.test/b.test.ts.sha')).toBe('sha256 bbbbbbbb..');
  expect(text('step-detail.outputs.changed')).toBe('this attempt');
  expect(text('step-detail.outputs.file.test/a.test.ts.kind')).toBe('added');
  expect(text('step-detail.outputs.note')).toBe('frozen-tests.json');
  absent(
    'step-detail.outputs.frozen.test/old.test.ts',
    'step-detail.diff',
    'step-detail.review.finding.1.text',
    'step-detail.review.gap',
    'step-detail.outputs.total',
  );
});

test('a write_tests step with no frozen list stays up', async () => {
  const port = await openCase({
    step: 'write_tests',
    role: 'builder',
    runStatus: 'passed',
    stepStatus: 'done',
    startedAt: START,
    endedAt: '2026-12-01T11:20:00.000Z',
    files: DIFF_FILE,
    review: 'The list ignores the query.',
    events: [{
      type: 'write_scope',
      started_at: START,
      step: 'write_tests',
      attempt: 1,
      payload: { changes: [{ path: 'test/a.test.ts', kind: 'added' }], restored: [] },
    }],
  });
  await show(`/runs/${RUN}/steps/write_tests/1`, port);
  expect(await see('step-detail.outputs.frozen.missing')).toBe('frozen list is missing');
  expect(text('step-detail.outputs.note')).toBe('frozen-tests.json');
  expect(text('step-detail.outputs.file.test/a.test.ts.kind')).toBe('added');
  absent('step-detail.diff', 'step-detail.review.finding.1.text');
});

test('a build step does not show the frozen list', async () => {
  const port = await openCase({
    runStatus: 'passed',
    stepStatus: 'done',
    startedAt: START,
    endedAt: '2026-12-01T11:20:00.000Z',
    files: DIFF_FILE,
    frozen: [[{ path: 'test/a.test.ts', sha256: SHA_A }]],
    events: [{
      type: 'write_scope',
      started_at: START,
      step: 'build',
      attempt: 1,
      payload: { changes: [{ path: 'src/a.ts', kind: 'modified' }], restored: [] },
    }],
  });
  await show(`/runs/${RUN}/steps/build/1`, port);
  expect(await see('step-detail.outputs.kind.src/a.ts')).toBe('modified');
  absent('step-detail.outputs.frozen.label', 'step-detail.outputs.frozen.test/a.test.ts');
});
