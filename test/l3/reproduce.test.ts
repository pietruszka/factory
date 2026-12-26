import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createApproveCommand } from '../../src/cli/approve.js';
import { runCli } from '../../src/cli/main.js';
import { createPlanCommand, type PlanCommandOptions } from '../../src/cli/plan.js';
import { createResumeCommand } from '../../src/cli/resume.js';
import { createRunCommand } from '../../src/cli/run.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLog, openEventLogReadOnly } from '../../src/event-log/open.js';
import type { GateRunner } from '../../src/gates/gate.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createPosixProcessTable } from '../../src/ports/process-table.js';
import { createPosixSpawner } from '../../src/ports/spawner.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { transition } from '../../src/run-state/transition.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { parseEnvelope, type CliRun } from '../support/cli-harness.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, loadScenario, type WorkerScenario } from '../support/fake-worker.js';
import { catalogSpy } from '../support/preflight.js';
import { scopeConfig } from '../support/write-scope.js';

const BUG_PLAN = loadScenario(join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios', 'plan-only-bug.json'));
const TEST_ONE = "npx vitest run 'src/todos.test.ts' -t 'ticks only the chosen todo'";
const RED = ' FAIL  src/todos.test.ts > ticks only the chosen todo\n';
const WRITE: WorkerScenario = { edits: [{ path: 'src/todos.test.ts', content: '// the new test\n' }], costUsd: 0.5 };
/** Stops the run at the first step of `building`, so a test sees only the reproduce part. */
const STOP_BUILD: WorkerScenario = { exitCode: 1, costUsd: 0 };
const NEXT =
  'Add more information to FE-123: the exact steps, the data and the expected result. Abandon it with factory abandon FE-123, then start again with factory plan FE-123. factory plan FE-123 --replace does both.';

type Ran = Awaited<ReturnType<GateRunner>>;
const PASS: Ran = { exitCode: 0, output: '', timedOut: false };

let home: string;
let checkout: string;
let deps: ReturnType<typeof createFakeDeps>;
let requests: StepRequest[];
let commands: string[];
const saved = { FACTORY_HOME: process.env.FACTORY_HOME, HOME: process.env.HOME };

async function cli(argv: string[], command?: Parameters<typeof runCli>[0]['commands']): Promise<CliRun> {
  let stdout = '';
  let stderr = '';
  const exitCode = await runCli({
    processVersion: 'v22.13.0',
    runGitVersion: async () => 'git version 2.40.0',
    packageVersion: '0.0.0-test',
    cwd: checkout,
    commands: command,
    argv: [...argv, '--json'],
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
  });
  return { exitCode, stdout, stderr };
}

function worker(steps: Record<string, WorkerScenario>): WorkerRuntime {
  const processTable = createPosixProcessTable();
  const spawner = createPosixSpawner({ processTable, deps });
  const play = (scenario: WorkerScenario) => createFakeWorkerRuntime({ scenario, spawner, processTable, deps });
  return {
    ...play(BUG_PLAN),
    start(request) {
      requests.push(request);
      return play(steps[request.stepId] ?? STOP_BUILD).start(request);
    },
  };
}

function options(steps: Record<string, WorkerScenario>): PlanCommandOptions {
  const tempDir = join(home, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  return {
    deps,
    source: createRecordingTicketSource({
      tickets: {
        'FE-123': {
          key: 'FE-123',
          summary: 'Example summary',
          description: '`src/todos.ts`',
          acceptanceCriteria: 'Example criteria',
          status: 'To Do',
          labels: ['bug'],
        },
      },
    }),
    runtime: () => worker(steps),
    model: 'test-model',
    probe: { processVersion: 'v24.1.0', runGitVersion: async () => 'git version 2.47.1' },
    loadCatalog: catalogSpy().loadCatalog,
    writeScope: { config: scopeConfig(), tempDir },
  };
}

/** Typecheck answers from `typecheck`, the one test from `testOne`, one entry per call; the last entry repeats. */
function gates(testOne: Ran[], typecheck: Ran[] = [PASS]): GateRunner {
  const next = (list: Ran[]) => (list.length > 1 ? list.shift() : list[0]) ?? PASS;
  return (command) => {
    commands.push(command);
    return Promise.resolve(next(command === 'npm run typecheck' ? typecheck : testOne));
  };
}

const building = (gateRun: GateRunner) => ({
  codeHost: createRecordingCodeHost({}),
  installRun: () => Promise.resolve({ exitCode: 0 }),
  gateRun,
});

const run = (steps: Record<string, WorkerScenario>, gateRun: GateRunner) =>
  cli(['run', 'FE-123'], { run: createRunCommand({ ...options(steps), ...building(gateRun) }) });

const resume = (steps: Record<string, WorkerScenario>, gateRun: GateRunner) =>
  cli(['resume', 'FE-123'], { resume: createResumeCommand({ deps, runtime: worker(steps), ...building(gateRun) }) });

function query(sql: string): Array<Record<string, unknown>> {
  const reader = openEventLogReadOnly({ env: process.env });
  try {
    return reader.query(sql);
  } finally {
    reader.close();
  }
}

const statuses = () => query("SELECT status FROM events WHERE type = 'run_status' ORDER BY id").map((row) => row.status);
const status = () => query('SELECT status FROM runs')[0]?.status;
const writes = () => requests.filter((request) => request.stepId === 'write_repro');
const reproEvents = () =>
  query("SELECT payload_json FROM events WHERE type = 'repro' ORDER BY id").map((row): unknown => JSON.parse(String(row.payload_json)));

function runFile(path: string): string {
  const { run_id, repo } = query('SELECT run_id, repo FROM runs')[0] ?? {};
  return readFileSync(join(openRunFolder(process.env, { repo: String(repo), ticket: 'FE-123' }).run(String(run_id)).path, path), 'utf8');
}

const errorOf = (result: CliRun) => (parseEnvelope(result) as unknown as { errors: Array<Record<string, unknown>> }).errors[0];

beforeEach(async () => {
  home = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-reproduce-l3-')));
  writeFileSync(join(home, '.factory-dev-home'), 'factory dev home marker\n');
  writeFileSync(join(home, 'config.yaml'), `version: 1\n\n${renderModelsSectionYaml()}\n`);
  writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = example-dev\n\temail = dev@example.test\n');
  process.env.FACTORY_HOME = home;
  process.env.HOME = home;
  deps = createFakeDeps();
  requests = [];
  commands = [];
  checkout = home;
  expect((await cli(['dev-init', '--sample', 'todo-v0'])).exitCode).toBe(0);
  checkout = join(home, 'cache', 'sandbox', 'todo-app');
  const planned = await cli(['plan', 'FE-123'], { plan: createPlanCommand(options({ plan: BUG_PLAN })) });
  expect(planned.exitCode, planned.stdout).toBe(0);
  expect((await cli(['approve', 'FE-123'], { approve: createApproveCommand({ deps }) })).exitCode).toBe(0);
});

afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(home, { recursive: true, force: true });
});

describe('the reproduce step', () => {
  test('a failing test moves the run to building and stores the attempt', async () => {
    await run({ write_repro: WRITE }, gates([{ exitCode: 1, output: RED, timedOut: false }]));

    expect(statuses().slice(-3)).toEqual(['reproducing', 'building', 'needs_human']);
    expect(commands).toEqual(['npm run typecheck', TEST_ONE]);
    expect(runFile('evidence/repro/attempt-1.txt')).toBe(
      `command: ${TEST_ONE}\nexit code: 1\nresult: the named test failed\n\n${RED}`,
    );
    expect(reproEvents()).toEqual([
      {
        attempt: 1,
        ok: true,
        exit_code: 1,
        test: 'src/todos.test.ts::ticks only the chosen todo',
        result: 'the named test failed',
        path: 'evidence/repro/attempt-1.txt',
      },
    ]);
  });

  test('a test that passes three times ends cannot_reproduce, and status asks for more information', async () => {
    const ran = await run({ write_repro: WRITE }, gates([PASS]));

    expect(ran.exitCode).toBe(1);
    expect(errorOf(ran)).toMatchObject({
      code: 'cannot_reproduce',
      message: 'The bug in FE-123 was not reproduced in 3 attempts. The last one: the test did not fail.',
      next: NEXT,
    });
    expect(status()).toBe('cannot_reproduce');
    expect(statuses()).not.toContain('building');
    const report = runFile('report.md');
    for (const n of [1, 2, 3]) {
      expect(report).toContain(`- Attempt ${n}: not reproduced, the test did not fail (\`evidence/repro/attempt-${n}.txt\`)\n`);
    }
    expect(report).toContain(NEXT);
    expect(writes()).toHaveLength(3);
    expect(writes()[0]?.prompt).not.toContain('previous attempt');
    expect(writes()[1]?.prompt).toContain('The previous attempt did not reproduce the bug: the test did not fail.');

    const shown = await cli(['status', 'FE-123']);
    expect((parseEnvelope(shown).data as { rows: unknown[] }).rows[0]).toMatchObject({ status: 'cannot_reproduce', next: NEXT });

    const again = await resume({ write_repro: WRITE }, gates([PASS]));
    expect(errorOf(again)).toMatchObject({ code: 'cannot_reproduce' });
    expect(writes()).toHaveLength(3);
  });

  test('a test that does not compile is not a reproduction and the next attempt starts', async () => {
    await run(
      { write_repro: WRITE },
      gates([{ exitCode: 1, output: RED, timedOut: false }], [{ exitCode: 2, output: 'error TS2304', timedOut: false }, PASS]),
    );

    expect(commands).toEqual(['npm run typecheck', 'npm run typecheck', TEST_ONE]);
    expect(reproEvents()).toMatchObject([
      { attempt: 1, ok: false, exit_code: 2, result: 'the typecheck gate failed' },
      { attempt: 2, ok: true, exit_code: 1 },
    ]);
    expect(runFile('evidence/repro/attempt-1.txt')).toContain('error TS2304');
    expect(statuses()).toContain('building');
  });

  test('a file that cannot be loaded is not a reproduction', async () => {
    const output = " FAIL  src/todos.test.ts [ src/todos.test.ts ]\nError: Cannot find module './nope'\n";
    const ran = await run({ write_repro: WRITE }, gates([{ exitCode: 1, output, timedOut: false }]));

    expect(errorOf(ran)).toMatchObject({ code: 'cannot_reproduce' });
    expect(reproEvents()).toMatchObject([{ ok: false }, { ok: false }, { ok: false }]);
  });

  test('a step that edits a source file ends breach and names the file', async () => {
    const ran = await run({ write_repro: { edits: [{ path: 'src/todos.ts', content: 'export {};\n' }], costUsd: 0.5 } }, gates([PASS]));

    expect(ran.exitCode).toBe(3);
    expect(errorOf(ran)).toMatchObject({
      code: 'repro_breach',
      message: 'The write_repro step for FE-123 stopped as breach. It changed src/todos.ts.',
    });
    expect(status()).toBe('breach');
    expect(commands).toEqual([]);
  });

  test('a cost that reaches the $6 cap stops as budget', async () => {
    const ran = await run({ write_repro: { ...WRITE, costUsd: 6 } }, gates([PASS]));

    expect(ran.exitCode).toBe(1);
    expect(errorOf(ran)).toMatchObject({ code: 'repro_stopped' });
    expect(status()).toBe('budget');
  });

  test('minutes used up by the last test run stop as timeout', async () => {
    const ran = await run({ write_repro: WRITE }, (command) => {
      commands.push(command);
      if (commands.length === 6) deps.advance(46 * 60_000);
      return Promise.resolve(PASS);
    });

    expect(errorOf(ran)).toMatchObject({ code: 'repro_stopped' });
    expect(status()).toBe('timeout');
  });

  test('a resume after a confirmed failure does not write or run the test again', async () => {
    const red = { exitCode: 1, output: RED, timedOut: false };
    await run({ write_repro: WRITE }, gates([red]));
    expect(status()).toBe('needs_human');

    await resume({ write_repro: WRITE }, gates([red]));

    expect(reproEvents()).toHaveLength(1);
    expect(requests.map((request) => request.stepId)).toEqual(['plan', 'write_repro', 'write_tests', 'write_tests']);
  });

  test('a run that stopped between the write and the test run only runs the test on resume', async () => {
    await run({ write_repro: WRITE }, () => Promise.reject(new Error('the process died')));
    expect(reproEvents()).toEqual([]);
    const log = openEventLog({ env: process.env, deps });
    const reader = openEventLogReadOnly({ env: process.env });
    transition({ env: process.env, deps, log, reader }, String(query('SELECT run_id FROM runs')[0]?.run_id), 'killed');
    reader.close();
    log.close();

    await resume({ write_repro: WRITE }, gates([{ exitCode: 1, output: RED, timedOut: false }]));

    expect(requests.map((request) => request.stepId)).toEqual(['plan', 'write_repro', 'write_tests']);
    expect(reproEvents()).toMatchObject([{ attempt: 1, ok: true }]);
  });

  test('a repo config with no gates.test_one stops before any worker starts', async () => {
    const file = join(home, 'repos', 'todo-app.yaml');
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^ {2}test_one: .*\n/m, ''));

    const ran = await run({ write_repro: WRITE }, gates([PASS]));

    expect(errorOf(ran)).toMatchObject({ code: 'test_one_missing', where: 'gates.test_one' });
    expect(status()).toBe('needs_human');
    expect(writes()).toEqual([]);
  });
});
