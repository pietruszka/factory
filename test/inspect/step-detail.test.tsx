// @vitest-environment jsdom
import { writeFileSync } from 'node:fs';
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect';
import { openEventLog, type EventLog } from '../../src/event-log/open';
import type { RunInput } from '../../src/event-log/schema';
import { createFakeProcessTable, type FakeProcessTable } from '../../src/ports/process-table';
import { createRunFolder } from '../../src/run-folder/create';
import { runFolderPath } from '../../src/run-folder/path';
import { approvalHash } from '../../src/run-folder/progress';
import { runCapture } from '../support/cli-harness';
import { eventLogSandbox, runInput, track, type EventLogSandbox } from '../support/event-log';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps';
import { cleanupStatusTest, pointEnvAt } from '../support/status';
import { see, text } from '../support/text';
import { routes } from '../../ui/routes';

const REPO = 'example-frontend';
const TICKET = 'FE-123';
const RUN = 'run-1';
const DAY = '2026-12-02T00:00:00.000Z';
const DAY_BEFORE = '2026-12-01T00:00:00.000Z';

afterEach(async () => {
  cleanup();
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
  writeFileSync(join(runFolderPath(sb.env, REPO, TICKET), name), body);
}

async function openBuild(options: {
  attempt?: number;
  endedAt?: string;
  deps?: FakeDeps;
  files?: Readonly<Record<string, string>>;
  usage?: Parameters<EventLog['appendEvent']>[0];
  review?: string;
  plan?: boolean;
  cleaned?: boolean;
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
  if (options.review !== undefined) {
    log.appendEvent({
      run_id: RUN,
      type: 'review',
      started_at: '2026-12-01T00:03:00.000Z',
      status: 'failed',
      payload: { verdict: 'changes_requested', outcome: 'changes_requested', problems: [options.review] },
    });
  }
  if (options.cleaned === true) {
    log.appendEvent({
      run_id: RUN,
      type: 'retention_cleaned',
      started_at: DAY_BEFORE,
      payload: { run_folder: 'runs/example-frontend/FE-123', paths: ['prompts/build.md'] },
    });
  }
  log.close();
  const port = await start(createFakeProcessTable(), options.deps);
  await show(`/runs/${RUN}/steps/build/${attempt}`, port);
}

test('the build step shows the saved prompt', async () => {
  await openBuild({ files: { 'prompts/build.md': 'Write the list view.' } });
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

test('a missing prompt on a run that ended 30 days ago is expired', async () => {
  await openBuild({
    endedAt: DAY_BEFORE,
    deps: createFakeDeps({ start: Date.parse('2026-12-31T00:00:00.000Z') }),
  });
  expect(await see('step-detail.prompt.gap')).toBe('expired');
});

test('a retention_cleaned path names a young missing prompt expired', async () => {
  await openBuild({
    endedAt: DAY_BEFORE,
    deps: createFakeDeps({ start: Date.parse(DAY) }),
    cleaned: true,
  });
  expect(await see('step-detail.prompt.gap')).toBe('expired');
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

test('the step shows the first line of the diff', async () => {
  await openBuild({
    files: {
      'evidence/diff.patch': 'diff --git a/src/list.ts b/src/list.ts\nindex 0000000..1111111\n',
    },
  });
  expect(await see('step-detail.diff')).toBe('diff --git a/src/list.ts b/src/list.ts');
});

test('attempt 2 shows the later prompt file', async () => {
  await openBuild({
    attempt: 2,
    files: {
      'prompts/build.md': 'Write the list view.',
      'prompts/build-2.md': 'Write the list again.',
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

test('the step shows the latest review problem', async () => {
  await openBuild({ review: 'The list ignores the query.' });
  expect(await see('step-detail.review.body')).toBe('The list ignores the query.');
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
  writeRunFile(sb, 'prompts/plan.md', 'Write the plan.');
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
  expect(await see('step-detail.outputs.approval')).toBe('approved · next: factory run FE-123');
  expect(text('step-detail.outputs.approval.meta')).toBe('operator · cli · 11:04:02');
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
  expect(await see('step-detail.outputs.none')).toBe('none for a plan step');
  expect(screen.queryByTestId('step-detail.diff')).toBeNull();
  expect(screen.queryByTestId('step-detail.review.body')).toBeNull();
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
  writeRunFile(sb, 'prompts/build.md', 'Write the list view.');
  writeRunFile(sb, 'prompts/build-2.md', 'Write the list again.');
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
