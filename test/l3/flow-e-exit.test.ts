import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { runM3Pass } from '../../scripts/live-m3-exit.js';
import { createPlanCommand, type PlanCommandOptions } from '../../src/cli/plan.js';
import { createRunCommand } from '../../src/cli/run.js';
import type { M3Pass } from '../../src/cost/m3-exit-report.js';
import type { GateRunner } from '../../src/gates/gate.js';
import { createRecordingCodeHost, type CodeHostCall } from '../../src/ports/code-host.js';
import { createPosixProcessTable } from '../../src/ports/process-table.js';
import { createPosixSpawner } from '../../src/ports/spawner.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, type WorkerScenario } from '../support/fake-worker.js';
import { m3Box } from '../support/m3-exit.js';
import { catalogSpy, probe } from '../support/preflight.js';

const REPRO = 'src/todos.test.ts::todos > ticks only the chosen todo';
const PLAN = `---
allowed_paths:
  - src/todos.ts
  - src/todos.test.ts
deny_paths: []
ac_checks:
  - ac: 1
    test: "${REPRO}"
  - ac: 2
    manual: "tick it twice"
  - ac: 3
    test: "${REPRO}"
repro:
  test: "${REPRO}"
  approach: "Add three todos, then tick the second."
  expected_failure: "The third todo is done."
open_questions: []
---

# Plan

Compare the id.
`;
const CAUSE = 'The toggle compared the id with the row index.';
const FIX = 'export const fixed = 1;\n';
const STEPS: Record<string, WorkerScenario> = {
  // The planner of the first live pass ran the test gate, which writes the report.
  plan: { edits: [{ path: 'plan.md', content: PLAN }, { path: 'coverage/junit.xml', content: '<testsuites/>' }], costUsd: 0.5 },
  write_repro: { edits: [{ path: 'src/todos.test.ts', content: '// the new test\n' }], costUsd: 0.5 },
  build: { edits: [{ path: 'src/todos.ts', content: FIX }], final: { json: { root_cause: CAUSE } }, costUsd: 1 },
  'fix-1': { edits: [{ path: 'src/todos.ts', content: `${FIX}// again\n` }], final: { json: { root_cause: CAUSE } }, costUsd: 0.25 },
  'review-1': { final: { json: { verdict: 'approve', criteria: [1, 2, 3].map((ac) => ({ ac, status: 'met' })), findings: [] } }, costUsd: 0.25 },
};
/** The describe title is in the test name and the file is the suite title, as Vitest writes it. */
const JUNIT =
  '<testsuites><testsuite name="src/todos.test.ts"><testcase classname="src/todos.test.ts" name="todos &gt; ticks only the chosen todo"/></testsuite></testsuites>';
const PASS = { exitCode: 0, output: '', timedOut: false };
const RED = { exitCode: 1, output: ' FAIL  src/todos.test.ts > todos > ticks only the chosen todo\n', timedOut: false };

interface Scenario {
  pass: M3Pass;
  exits: number[];
  /** What the last command printed, for a failure message. */
  last: string | undefined;
  statuses: unknown[];
  steps: unknown[];
  rows: unknown[];
  host: CodeHostCall[];
  /** The hidden test runner was given a worktree that holds the hidden test and the fix. */
  graded: Array<{ hidden: boolean; fix: string }>;
  file: (path: string) => string;
}

/** Plan, approve and run TODO-1 of the todo-v1 sample through the live script's own pass. Fake worker, gates and hosts. */
async function runBug(testOne: Array<typeof PASS>, suite: Array<typeof PASS>): Promise<Scenario> {
  const deps = createFakeDeps();
  const host = createRecordingCodeHost({});
  host.allow('push');
  host.allow('openDraftPr');
  const next = (list: Array<typeof PASS>) => (list.length > 1 ? list.shift() : list[0]) ?? PASS;
  const gateRun: GateRunner = (command, { cwd }) => {
    if (command.startsWith('npx vitest')) return Promise.resolve(next(testOne));
    if (!command.startsWith('npm test')) return Promise.resolve(PASS);
    mkdirSync(join(cwd, 'coverage'), { recursive: true });
    writeFileSync(join(cwd, 'coverage', 'junit.xml'), JUNIT);
    return Promise.resolve(next(suite));
  };
  const ticket = {
    key: 'TODO-1',
    summary: 'Ticking "eggs" ticks "bread"',
    description: 'The list is on the screen in `src/App.tsx`.',
    acceptanceCriteria: '- Ticks that todo\n- Opens it again\n- A new test covers it',
    status: 'To Do',
    labels: ['bug'],
  };
  const options: PlanCommandOptions = {
    deps,
    source: createRecordingTicketSource({ tickets: { 'TODO-1': ticket } }),
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    runtime: () => {
      const processTable = createPosixProcessTable();
      const spawner = createPosixSpawner({ processTable, deps });
      const play = (scenario: WorkerScenario) => createFakeWorkerRuntime({ scenario, spawner, processTable, deps });
      return { ...play({}), start: (request) => play(STEPS[request.stepId] ?? { exitCode: 1 }).start(request) };
    },
  };
  const cost = { rateTable: {}, minutes: 45, expectedUsage: [] };
  const box = m3Box({
    plan: createPlanCommand(options),
    run: createRunCommand({ ...options, cost, codeHost: host, installRun: () => Promise.resolve({ exitCode: 0 }), gateRun }),
  });
  boxes.push(box);
  const graded: Scenario['graded'] = [];
  try {
    const pass = await runM3Pass({
      env: box.env,
      flow: 'E',
      index: 0,
      origin: 'https://example.invalid/example-org/sandbox.git',
      factory: box.factory,
      hiddenTest: (worktree) => {
        graded.push({
          hidden: readFileSync(join(worktree, 'src', 'toggle.hidden.test.tsx'), 'utf8').includes('hidden: ticking'),
          fix: readFileSync(join(worktree, 'src', 'todos.ts'), 'utf8'),
        });
        return true;
      },
    });
    const folder = openRunFolder(process.env, { repo: 'todo-app', ticket: 'TODO-1' }).run(String(pass.cells[0])).path;
    return {
      pass,
      exits: box.runs.map((run) => run.exitCode),
      last: box.runs.at(-1)?.stdout,
      statuses: box.query("SELECT status FROM events WHERE type = 'run_status' ORDER BY id").map((row) => row.status),
      steps: box.query('SELECT step FROM steps ORDER BY rowid').map((row) => row.step),
      rows: box.query("SELECT item, ok FROM check_rows WHERE item LIKE 'repro-%' OR item LIKE 'ac-%' ORDER BY id"),
      host: [...host.calls],
      graded,
      file: (path) => readFileSync(join(folder, path), 'utf8'),
    };
  } finally {
    box.restore();
  }
}

const boxes: Array<ReturnType<typeof m3Box>> = [];
afterAll(() => {
  for (const box of boxes) box.remove();
});

describe('flow E on the todo-v1 bug', () => {
  let ran: Scenario;
  beforeAll(async () => {
    ran = await runBug([RED, PASS], [{ ...PASS, exitCode: 1 }, PASS]);
  });

  test('E-1: a new test fails on the base commit before any code changes', () => {
    expect(ran.exits, ran.last).toEqual([0, 0, 0, 0]);
    expect(ran.steps).toEqual(['plan', 'write_repro', 'build', 'fix-1', 'review-1']);
    expect(ran.statuses).toEqual([
      'routing',
      'planning',
      'awaiting_approval',
      'reproducing',
      'building',
      'gating',
      'verifying',
      'reviewing',
      'opening_pr',
      'passed',
    ]);
    expect(ran.file('evidence/repro/attempt-1.txt')).toContain('exit code: 1\nresult: the named test failed\n');
  });

  test('E-3: the frozen test and every criterion pass after one fix loop', () => {
    expect(JSON.parse(ran.file('frozen-tests.json'))).toMatchObject({ files: [{ path: 'src/todos.test.ts', kind: 'repro' }] });
    expect(ran.rows).toEqual(
      expect.arrayContaining([
        { item: 'ac-1', ok: 1 },
        { item: 'ac-3', ok: 1 },
        { item: 'repro-unchanged', ok: 1 },
        { item: 'repro-green', ok: 1 },
      ]),
    );
    expect(ran.rows).not.toContainEqual(expect.objectContaining({ ok: 0 }));
  });

  test('E-4: one draft pull request shows the root cause and the regression test', () => {
    expect(ran.host.map((call) => call.method)).toEqual(['push', 'openDraftPr']);
    const opened = ran.host[1]?.args as { title: string; body: string } | undefined;
    expect(opened?.title).toBe('fix(TODO-1): Ticking "eggs" ticks "bread"');
    expect(opened?.body).toContain(`## Root cause\n\n${CAUSE}\n\n## Regression test\n\n\`${REPRO}\`\n`);
  });

  test('the pass is graded with the hidden test in the finished worktree', () => {
    expect(ran.graded).toEqual([{ hidden: true, fix: `${FIX}// again\n` }]);
    expect(ran.pass).toMatchObject({ flow: 'E', spent: 2.5, failures: [] });
  });
});

test('E-2: a bug that no test reproduces ends cannot_reproduce after three attempts, with no code change', async () => {
  const ran = await runBug([PASS], [PASS]);

  expect(ran.exits).toEqual([0, 0, 0, 1]);
  expect(ran.steps).toEqual(['plan', 'write_repro', 'write_repro', 'write_repro']);
  expect(ran.statuses.at(-1)).toBe('cannot_reproduce');
  expect(ran.host).toEqual([]);
  expect(ran.graded).toEqual([]);
  expect(ran.pass.failures).toEqual(['status cannot_reproduce', 'no draft PR', 'hidden test failed']);
});
