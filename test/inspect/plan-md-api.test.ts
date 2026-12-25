import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect.js';
import { openEventLog, type EventLog } from '../../src/event-log/open.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createRunFolder } from '../../src/run-folder/create.js';
import { runFolderPath } from '../../src/run-folder/path.js';
import { approvalHash } from '../../src/run-folder/progress.js';
import { runCapture } from '../support/cli-harness.js';
import { eventLogSandbox, runInput, track, type EventLogSandbox } from '../support/event-log.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { cleanupStatusTest, pointEnvAt } from '../support/status.js';

const REPO = 'example-frontend';
const TICKET = 'FE-123';
const CLOCK = Date.parse('2026-06-01T00:00:00.000Z');
const EXPIRE_MS = 30 * 24 * 60 * 60 * 1000;
const YAML = [
  'allowed_paths:',
  '  - src/list.ts',
  'deny_paths: []',
  'ac_checks:',
  '  - ac: 1',
  '    test: test/list.test.ts::shows the list',
  'open_questions: []',
].join('\n');
const PROGRESS = [
  '<!-- factory:progress:begin -->',
  '## Pipeline progress',
  '',
  '- Current step: plan',
  '- Done steps: none',
  '- Last result: ok',
  '<!-- factory:progress:end -->',
].join('\n');

afterEach(async () => {
  await Promise.all(openInspectServers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  cleanupStatusTest();
});

function listenInfo(server: Server): AddressInfo {
  const info = server.address();
  if (info === null || typeof info === 'string') throw new Error('server has no address');
  return info;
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

interface PlanMdJson {
  state: string;
  text: string | null;
  front_matter: string | null;
  body: string | null;
  lines: number | null;
  bytes: number | null;
}

interface StepJson {
  step: {
    plan: Array<{ ac: number }>;
    gaps: string[];
    plan_md: PlanMdJson | null;
    plan_outputs: { gap: boolean; plan_hash: string | null; approval: string } | null;
    outputs: { state: string | null; pending: string[] };
  } | null;
}

function planFile(sb: EventLogSandbox, runId = 'run_0001'): string {
  return join(runFolderPath(sb.env, REPO, TICKET), 'runs', runId, 'plan.md');
}

function writePlan(sb: EventLogSandbox, body: string | Buffer, runId = 'run_0001'): void {
  const path = planFile(sb, runId);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, body);
}

function validPlan(): string {
  return `---\n${YAML}\n---\n\n# Goal\n\nBuild the list.\n${PROGRESS}\n`;
}

function lineCount(text: string): number {
  if (text === '') return 0;
  const trimmed = text.endsWith('\n') ? text.slice(0, -1) : text;
  return trimmed.split('\n').length;
}

function writePack(sb: EventLogSandbox, runId: string): void {
  const path = join(runFolderPath(sb.env, REPO, TICKET), 'runs', runId, 'context', 'pack.json');
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, `${JSON.stringify({
    criteria: [{ ac: 1, text: 'Show the list' }],
    protected_globs: [],
  })}\n`);
}

function home(): EventLogSandbox {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  createRunFolder({ env: sb.env, repo: REPO, ticket: TICKET });
  writePack(sb, 'run_0001');
  writePack(sb, 'run_0002');
  writePack(sb, 'run_0003');
  writePack(sb, 'run_0004');
  return sb;
}

function openLog(sb: EventLogSandbox): EventLog {
  return track(openEventLog({ env: sb.env, deps: createFakeDeps({ start: CLOCK }) }));
}

async function serve(): Promise<number> {
  const opened = await runCapture(['inspect'], {
    commands: { inspect: createInspectCommand({ processTable: createFakeProcessTable(), deps: createFakeDeps({ start: CLOCK }) }) },
  });
  expect(opened.exitCode, opened.stderr).toBe(0);
  const server = openInspectServers[0];
  if (!server) throw new Error('inspect did not listen');
  return listenInfo(server).port;
}

async function stepAt(port: number, runId: string, step: string): Promise<StepJson> {
  return await httpGet(port, `/api/runs/${runId}/steps/${step}/1`) as StepJson;
}

test('a done plan step returns the file text, the fence split, and the same approval hash', async () => {
  const sb = home();
  const text = validPlan();
  writePlan(sb, text);
  const log = openLog(sb);
  log.insertRun(runInput({ run_id: 'run_0001', status: 'passed', started_at: '2026-05-31T00:00:00.000Z', ended_at: '2026-05-31T01:00:00.000Z' }));
  log.upsertStep({ run_id: 'run_0001', step: 'plan', attempt: 1, role: 'planner', status: 'done', started_at: '2026-05-31T00:01:00.000Z' });
  log.close();
  const body = await stepAt(await serve(), 'run_0001', 'plan');
  const plan = body.step?.plan_md;
  expect(plan?.state).toBe('ok');
  expect(plan?.text).toBe(text);
  expect(plan?.front_matter).toBe(YAML);
  expect(plan?.body).toBe(`\n# Goal\n\nBuild the list.\n${PROGRESS}\n`);
  expect(plan?.lines).toBe(lineCount(text));
  expect(plan?.bytes).toBe(Buffer.byteLength(text));
  expect(plan?.text?.includes('<!-- factory:progress:begin -->')).toBe(true);
  expect(body.step?.plan_outputs?.plan_hash).toBe(approvalHash(text));
  expect(body.step?.plan.map((row) => row.ac)).toEqual([1]);
});

test('a plan without a closed front matter is still ok and keeps the whole file as the body', async () => {
  const sb = home();
  const plain = '# Goal\n\nText\n';
  const unclosed = '---\nallowed_paths:\n  - src/list.ts\n';
  writePlan(sb, plain);
  const log = openLog(sb);
  log.insertRun(runInput({ run_id: 'run_0001', status: 'passed', started_at: '2026-05-31T00:00:00.000Z', ended_at: '2026-05-31T01:00:00.000Z' }));
  log.upsertStep({ run_id: 'run_0001', step: 'plan', attempt: 1, role: 'planner', status: 'done', started_at: '2026-05-31T00:01:00.000Z' });
  log.insertRun(runInput({ run_id: 'run_0002', status: 'passed', started_at: '2026-05-31T00:00:00.000Z', ended_at: '2026-05-31T01:00:00.000Z' }));
  log.upsertStep({ run_id: 'run_0002', step: 'plan', attempt: 1, role: 'planner', status: 'done', started_at: '2026-05-31T00:01:00.000Z' });
  log.close();
  const port = await serve();
  const noFence = await stepAt(port, 'run_0001', 'plan');
  expect(noFence.step?.plan_md).toMatchObject({ state: 'ok', text: plain, front_matter: null, body: plain });
  writePlan(sb, unclosed, 'run_0002');
  const openFence = await stepAt(port, 'run_0002', 'plan');
  expect(openFence.step?.plan_md).toMatchObject({ state: 'ok', text: unclosed, front_matter: null, body: unclosed });
});

test('a plan validatePlan rejects is still shown, with a null plan hash', async () => {
  const sb = home();
  const text = '---\ndeny_paths: []\nac_checks: []\nopen_questions: []\n---\n\nBody.\n';
  writePlan(sb, text);
  const log = openLog(sb);
  log.insertRun(runInput({ run_id: 'run_0001', status: 'passed', started_at: '2026-05-31T00:00:00.000Z', ended_at: '2026-05-31T01:00:00.000Z' }));
  log.upsertStep({ run_id: 'run_0001', step: 'plan', attempt: 1, role: 'planner', status: 'done', started_at: '2026-05-31T00:01:00.000Z' });
  log.close();
  const body = await stepAt(await serve(), 'run_0001', 'plan');
  expect(body.step?.plan_md).toMatchObject({ state: 'ok', text, front_matter: 'deny_paths: []\nac_checks: []\nopen_questions: []' });
  expect(body.step?.plan).toEqual([]);
  expect(body.step?.gaps).toContain('plan.md');
  expect(body.step?.plan_outputs?.plan_hash).toBeNull();
});

test('a CRLF plan stays ok and does not split the front matter', async () => {
  const sb = home();
  const text = validPlan().replace(/\n/g, '\r\n');
  writePlan(sb, text);
  const log = openLog(sb);
  log.insertRun(runInput({ run_id: 'run_0001', status: 'passed', started_at: '2026-05-31T00:00:00.000Z', ended_at: '2026-05-31T01:00:00.000Z' }));
  log.upsertStep({ run_id: 'run_0001', step: 'plan', attempt: 1, role: 'planner', status: 'done', started_at: '2026-05-31T00:01:00.000Z' });
  log.close();
  const plan = (await stepAt(await serve(), 'run_0001', 'plan')).step?.plan_md;
  expect(plan?.state).toBe('ok');
  expect(plan?.front_matter).toBeNull();
  expect(plan?.text).toBe(text);
  expect(plan?.text?.includes('\r')).toBe(true);
});

test('an empty plan.md is ok with zero lines and zero bytes', async () => {
  const sb = home();
  writePlan(sb, '');
  const log = openLog(sb);
  log.insertRun(runInput({ run_id: 'run_0001', status: 'passed', started_at: '2026-05-31T00:00:00.000Z', ended_at: '2026-05-31T01:00:00.000Z' }));
  log.upsertStep({ run_id: 'run_0001', step: 'plan', attempt: 1, role: 'planner', status: 'done', started_at: '2026-05-31T00:01:00.000Z' });
  log.close();
  const plan = (await stepAt(await serve(), 'run_0001', 'plan')).step?.plan_md;
  expect(plan).toMatchObject({ state: 'ok', text: '', front_matter: null, body: '', lines: 0, bytes: 0 });
});

test('a missing plan.md is missing, expired after 30 days, or expired when retention lists it', async () => {
  const sb = home();
  const log = openLog(sb);
  const young = '2026-05-31T01:00:00.000Z';
  const aged = new Date(CLOCK - EXPIRE_MS).toISOString();
  log.insertRun(runInput({ run_id: 'run_0001', status: 'passed', started_at: '2026-05-31T00:00:00.000Z', ended_at: young }));
  log.upsertStep({ run_id: 'run_0001', step: 'plan', attempt: 1, role: 'planner', status: 'done', started_at: '2026-05-31T00:01:00.000Z' });
  log.insertRun(runInput({ run_id: 'run_0002', status: 'passed', started_at: aged, ended_at: aged }));
  log.upsertStep({ run_id: 'run_0002', step: 'plan', attempt: 1, role: 'planner', status: 'done', started_at: aged });
  log.insertRun(runInput({ run_id: 'run_0003', status: 'passed', started_at: '2026-05-31T00:00:00.000Z', ended_at: young }));
  log.upsertStep({ run_id: 'run_0003', step: 'plan', attempt: 1, role: 'planner', status: 'done', started_at: '2026-05-31T00:01:00.000Z' });
  log.appendEvent({
    run_id: 'run_0003',
    type: 'retention_cleaned',
    started_at: young,
    payload: { run_folder: 'runs/example-frontend/FE-123', paths: ['plan.md'] },
  });
  log.insertRun(runInput({ run_id: 'run_0004', status: 'passed', started_at: '2026-05-31T00:00:00.000Z', ended_at: young }));
  log.upsertStep({ run_id: 'run_0004', step: 'plan', attempt: 1, role: 'planner', status: 'done', started_at: '2026-05-31T00:01:00.000Z' });
  log.appendEvent({
    run_id: 'run_0004',
    type: 'retention_cleaned',
    started_at: young,
    payload: { run_folder: 'runs/example-frontend/FE-123', paths: ['prompts/plan.md'] },
  });
  log.close();
  const port = await serve();
  const blank = { text: null, front_matter: null, body: null, lines: null, bytes: null };
  const missing = await stepAt(port, 'run_0001', 'plan');
  expect(missing.step?.plan_md).toMatchObject({ state: 'missing', ...blank });
  expect(missing.step?.plan_outputs?.gap).toBe(true);
  const expired = await stepAt(port, 'run_0002', 'plan');
  expect(expired.step?.plan_md?.state).toBe('expired');
  const listed = await stepAt(port, 'run_0003', 'plan');
  expect(listed.step?.plan_md?.state).toBe('expired');
  const promptOnly = await stepAt(port, 'run_0004', 'plan');
  expect(promptOnly.step?.plan_md?.state).toBe('missing');
});

test('a running plan step stays pending even when an older plan.md is on disk', async () => {
  const sb = home();
  writePlan(sb, validPlan(), 'run_0000');
  const log = openLog(sb);
  log.insertRun(runInput({ run_id: 'run_0001', status: 'planning', started_at: '2026-05-31T00:00:00.000Z' }));
  log.upsertStep({ run_id: 'run_0001', step: 'plan', attempt: 1, role: 'planner', status: 'running', started_at: '2026-05-31T00:01:00.000Z' });
  log.close();
  const body = await stepAt(await serve(), 'run_0001', 'plan');
  expect(body.step?.plan_md).toMatchObject({ state: 'pending', text: null, body: null });
  expect(body.step?.plan_outputs?.plan_hash).toBeNull();
  expect(body.step?.outputs.pending).toEqual(['ACs', 'Plan hash', 'Approval']);
  expect(body.step?.outputs.state).toBe('running');
});

test('bytes that are not UTF-8 are unreadable', async () => {
  const sb = home();
  writePlan(sb, Buffer.from([0xff, 0xfe, 0xfd]));
  const log = openLog(sb);
  log.insertRun(runInput({ run_id: 'run_0001', status: 'passed', started_at: '2026-05-31T00:00:00.000Z', ended_at: '2026-05-31T01:00:00.000Z' }));
  log.upsertStep({ run_id: 'run_0001', step: 'plan', attempt: 1, role: 'planner', status: 'done', started_at: '2026-05-31T00:01:00.000Z' });
  log.close();
  const plan = (await stepAt(await serve(), 'run_0001', 'plan')).step?.plan_md;
  expect(plan).toMatchObject({ state: 'unreadable', text: null, front_matter: null, body: null, lines: null, bytes: null });
});

test('a failed plan step does not return an older plan.md', async () => {
  const sb = home();
  writePlan(sb, validPlan(), 'run_0000');
  const log = openLog(sb);
  log.insertRun(runInput({ run_id: 'run_0001', status: 'needs_human', started_at: '2026-05-31T00:00:00.000Z' }));
  log.upsertStep({
    run_id: 'run_0001',
    step: 'plan',
    attempt: 1,
    role: 'planner',
    status: 'failed',
    exit_reason: 'exit_nonzero',
    started_at: '2026-05-31T00:01:00.000Z',
  });
  log.close();
  const body = await stepAt(await serve(), 'run_0001', 'plan');
  expect(body.step?.plan_md?.state).toBe('missing');
  expect(body.step?.plan_md?.text).toBeNull();
  expect(body.step?.plan).toEqual([]);
  expect(body.step?.plan_outputs?.plan_hash).toBeNull();
});

test('a non-plan step leaves plan_md null and still returns the plan slice', async () => {
  const sb = home();
  writePlan(sb, validPlan());
  const log = openLog(sb);
  log.insertRun(runInput({ run_id: 'run_0001', status: 'passed', started_at: '2026-05-31T00:00:00.000Z', ended_at: '2026-05-31T01:00:00.000Z' }));
  log.upsertStep({ run_id: 'run_0001', step: 'build', attempt: 1, role: 'builder', status: 'done', started_at: '2026-05-31T00:02:00.000Z' });
  log.close();
  const body = await stepAt(await serve(), 'run_0001', 'build');
  expect(body.step?.plan_md).toBeNull();
  expect(body.step?.plan.map((row) => row.ac)).toEqual([1]);
});
