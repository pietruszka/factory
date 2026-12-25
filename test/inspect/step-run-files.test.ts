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
import { runCapture } from '../support/cli-harness.js';
import { eventLogSandbox, runInput, track, type EventLogSandbox } from '../support/event-log.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { cleanupStatusTest, pointEnvAt } from '../support/status.js';

const REPO = 'example-frontend';
const TICKET = 'FE-123';
const DIFF = 'diff --git a/src/App.tsx b/src/App.tsx\n';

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

function planMarkdown(): string {
  return [
    '---',
    'allowed_paths:',
    '  - src/App.tsx',
    'deny_paths: []',
    'ac_checks:',
    '  - ac: 1',
    '    test: test/app.test.ts::first check',
    '  - ac: 2',
    '    test: test/app.test.ts::second check',
    '  - ac: 3',
    '    test: test/app.test.ts::third check',
    '  - ac: 4',
    '    test: test/app.test.ts::fourth check',
    'open_questions: []',
    '---',
    '',
    'Example plan.',
    '',
  ].join('\n');
}

interface StepBody {
  step: {
    plan: Array<{ ac: number }>;
    diff: string | null;
    gaps: string[];
    plan_outputs: { gap: boolean; plan_hash: string | null } | null;
  } | null;
}

test('a failed plan step does not show an older run plan or diff, and a run with no plan step still does', async () => {
  const sb: EventLogSandbox = eventLogSandbox();
  pointEnvAt(sb);
  const folder = createRunFolder({ env: sb.env, repo: REPO, ticket: TICKET });
  const pack = `${JSON.stringify({
    criteria: [
      { ac: 1, text: 'First check' },
      { ac: 2, text: 'Second check' },
      { ac: 3, text: 'Third check' },
      { ac: 4, text: 'Fourth check' },
    ],
    protected_globs: [],
  })}\n`;
  for (const runId of ['run-1', 'run-3']) {
    mkdirSync(join(folder, 'runs', runId, 'context'), { recursive: true });
    mkdirSync(join(folder, 'runs', runId, 'evidence'), { recursive: true });
    writeFileSync(join(folder, 'runs', runId, 'context', 'pack.json'), pack);
    writeFileSync(join(folder, 'runs', runId, 'plan.md'), planMarkdown());
    writeFileSync(join(folder, 'runs', runId, 'evidence', 'diff.patch'), DIFF);
  }
  writeFileSync(join(folder, 'plan.md'), 'leftover ticket-root plan\n');
  const log: EventLog = track(openEventLog({ env: sb.env, deps: createFakeDeps() }));
  log.insertRun(runInput({
    run_id: 'run-1',
    repo: REPO,
    ticket: TICKET,
    flow: 'A',
    status: 'passed',
    started_at: '2026-03-01T00:00:00.000Z',
    ended_at: '2026-03-01T00:03:00.000Z',
  }));
  log.upsertStep({
    run_id: 'run-1',
    step: 'plan',
    attempt: 1,
    role: 'planner',
    status: 'done',
    exit_reason: 'ok',
    started_at: '2026-03-01T00:01:00.000Z',
  });
  log.upsertStep({
    run_id: 'run-1',
    step: 'build',
    attempt: 1,
    role: 'builder',
    status: 'done',
    started_at: '2026-03-01T00:02:00.000Z',
  });
  log.insertRun(runInput({
    run_id: 'run-2',
    repo: REPO,
    ticket: TICKET,
    flow: 'A',
    status: 'needs_human',
    started_at: '2026-03-02T00:00:00.000Z',
  }));
  log.upsertStep({
    run_id: 'run-2',
    step: 'plan',
    attempt: 1,
    role: 'planner',
    status: 'failed',
    exit_reason: 'exit_nonzero',
    started_at: '2026-03-02T00:01:00.000Z',
  });
  log.insertRun(runInput({
    run_id: 'run-3',
    repo: REPO,
    ticket: TICKET,
    flow: 'A',
    status: 'passed',
    started_at: '2026-03-03T00:00:00.000Z',
    ended_at: '2026-03-03T00:01:00.000Z',
  }));
  log.close();

  const opened = await runCapture(['inspect'], { commands: { inspect: createInspectCommand({ processTable: createFakeProcessTable() }) } });
  expect(opened.exitCode, opened.stderr).toBe(0);
  const server = openInspectServers[0];
  if (!server) throw new Error('inspect did not listen');
  const port = listenInfo(server).port;

  const failed = (await httpGet(port, '/api/runs/run-2/steps/plan/1')) as StepBody;
  const older = (await httpGet(port, '/api/runs/run-1/steps/plan/1')) as StepBody;
  const noPlanStep = (await httpGet(port, '/api/runs/run-3/steps/plan/1')) as StepBody;

  expect(failed.step?.plan).toEqual([]);
  expect(failed.step?.gaps).toContain('plan.md');
  expect(failed.step?.diff).toBeNull();
  expect(failed.step?.plan_outputs).toMatchObject({ gap: true, plan_hash: null });
  expect(older.step?.plan.map((row) => row.ac)).toEqual([1, 2, 3, 4]);
  expect(noPlanStep.step?.plan.map((row) => row.ac)).toEqual([1, 2, 3, 4]);
});
