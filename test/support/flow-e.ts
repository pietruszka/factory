import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect } from 'vitest';

import { createApproveCommand } from '../../src/cli/approve.js';
import { runCli } from '../../src/cli/main.js';
import { createPlanCommand, type PlanCommandOptions } from '../../src/cli/plan.js';
import { createResumeCommand } from '../../src/cli/resume.js';
import { createRunCommand } from '../../src/cli/run.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLogReadOnly } from '../../src/event-log/open.js';
import type { GateRunner } from '../../src/gates/gate.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createPosixProcessTable } from '../../src/ports/process-table.js';
import { createPosixSpawner } from '../../src/ports/spawner.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { parseEnvelope, type CliRun } from './cli-harness.js';
import { createFakeDeps } from './fake-deps.js';
import { createFakeWorkerRuntime, loadScenario, type WorkerScenario } from './fake-worker.js';
import { catalogSpy } from './preflight.js';
import { git } from './work-repo.js';
import { scopeConfig } from './write-scope.js';

const SCENARIOS = join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios');
export const BUG_PLAN = loadScenario(join(SCENARIOS, 'plan-only-bug.json'));
const REVIEW_APPROVE = loadScenario(join(SCENARIOS, 'review-approve.json'));
export const TEST_ONE = "npx vitest run 'src/todos.test.ts' -t 'ticks only the chosen todo'";
/** The test `write_repro` writes. */
export const WRITE: WorkerScenario = { edits: [{ path: 'src/todos.test.ts', content: '// the new test\n' }], costUsd: 0.5 };
/** A builder that fails, so a test sees only what comes before `building`. */
const STOP_BUILD: WorkerScenario = { exitCode: 1, costUsd: 0 };
const REPORT = '<testsuites><testcase name="ticks only the chosen todo" file="src/todos.test.ts"/></testsuites>';

export type Ran = Awaited<ReturnType<GateRunner>>;
export const PASS: Ran = { exitCode: 0, output: '', timedOut: false };
export const RED: Ran = { exitCode: 1, output: ' FAIL  src/todos.test.ts > ticks only the chosen todo\n', timedOut: false };

/** What each command answers, one entry per call. The last entry repeats, and a missing list passes. */
export interface Answers {
  testOne?: Ran[];
  typecheck?: Ran[];
  test?: Ran[];
}

type Steps = Record<string, WorkerScenario>;

export const errorOf = (result: CliRun) => (parseEnvelope(result) as unknown as { errors: Array<Record<string, unknown>> }).errors[0];

export function query(sql: string): Array<Record<string, unknown>> {
  const reader = openEventLogReadOnly({ env: process.env });
  try {
    return reader.query(sql);
  } finally {
    reader.close();
  }
}

export const status = () => query('SELECT status FROM runs ORDER BY rowid DESC')[0]?.status;

/** The text of a file in the run folder of the one run. */
export function runFile(path: string): string {
  const { run_id, repo } = query('SELECT run_id, repo FROM runs ORDER BY rowid DESC')[0] ?? {};
  return readFileSync(join(openRunFolder(process.env, { repo: String(repo), ticket: 'FE-123' }).run(String(run_id)).path, path), 'utf8');
}

/** A throwaway home with the sample app and one approved flow E plan per test. Fake worker, host, tickets and gates. */
export function useFlowE() {
  let home = '';
  let checkout = '';
  let deps = createFakeDeps();
  let host = createRecordingCodeHost({});
  const requests: StepRequest[] = [];
  const commands: string[] = [];
  const saved = { FACTORY_HOME: process.env.FACTORY_HOME, HOME: process.env.HOME };

  async function cli(argv: string[], commandsOf?: Parameters<typeof runCli>[0]['commands']): Promise<CliRun> {
    let stdout = '';
    let stderr = '';
    const exitCode = await runCli({
      processVersion: 'v22.13.0',
      runGitVersion: async () => 'git version 2.40.0',
      packageVersion: '0.0.0-test',
      cwd: checkout,
      commands: commandsOf,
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

  function worker(steps: Steps): WorkerRuntime {
    const processTable = createPosixProcessTable();
    const spawner = createPosixSpawner({ processTable, deps });
    const play = (scenario: WorkerScenario) => createFakeWorkerRuntime({ scenario, spawner, processTable, deps });
    return {
      ...play(BUG_PLAN),
      start(request) {
        requests.push(request);
        return play(steps[request.stepId] ?? (request.stepId === 'review-1' ? { ...REVIEW_APPROVE, costUsd: 0 } : STOP_BUILD)).start(request);
      },
    };
  }

  function options(steps: Steps, description = '`src/todos.ts`'): PlanCommandOptions {
    const tempDir = join(home, 'scratch');
    mkdirSync(tempDir, { recursive: true });
    return {
      deps,
      source: createRecordingTicketSource({
        tickets: {
          'FE-123': {
            key: 'FE-123',
            summary: 'Example summary',
            description,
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

  /** The test gate also writes the JUnit report, into a folder the sample ignores. */
  function gates(answers: Answers): GateRunner {
    const next = (list: Ran[] = [PASS]) => (list.length > 1 ? list.shift() : list[0]) ?? PASS;
    return (command, { cwd }) => {
      commands.push(command);
      if (command === 'npm run typecheck') return Promise.resolve(next(answers.typecheck));
      if (command.startsWith('npx vitest')) return Promise.resolve(next(answers.testOne));
      if (command !== 'npm test') return Promise.resolve(PASS);
      mkdirSync(dirname(join(cwd, 'coverage/junit.xml')), { recursive: true });
      writeFileSync(join(cwd, 'coverage/junit.xml'), REPORT);
      return Promise.resolve(next(answers.test));
    };
  }

  const building = (gateRun: GateRunner) => ({ codeHost: host, installRun: () => Promise.resolve({ exitCode: 0 }), gateRun });
  const runnerOf = (answers: Answers | GateRunner): GateRunner => (answers instanceof Function ? answers : gates(answers));

  const plan = (scenario: WorkerScenario, args: string[] = [], description?: string): Promise<CliRun> =>
    cli(['plan', 'FE-123', '--replace', ...args], { plan: createPlanCommand(options({ plan: scenario }, description)) });

  async function approvePlan(scenario: WorkerScenario, args?: string[]): Promise<void> {
    const planned = await plan(scenario, args);
    expect(planned.exitCode, planned.stdout).toBe(0);
    expect((await cli(['approve', 'FE-123'], { approve: createApproveCommand({ deps }) })).exitCode).toBe(0);
  }

  function editConfig(edit: (text: string) => string): void {
    const file = join(home, 'repos', 'todo-app.yaml');
    writeFileSync(file, edit(readFileSync(file, 'utf8')));
  }

  beforeEach(async () => {
    home = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-flow-e-')));
    writeFileSync(join(home, '.factory-dev-home'), 'factory dev home marker\n');
    writeFileSync(join(home, 'config.yaml'), `version: 1\n\n${renderModelsSectionYaml()}\n`);
    writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = example-dev\n\temail = dev@example.test\n');
    process.env.FACTORY_HOME = home;
    process.env.HOME = home;
    deps = createFakeDeps();
    host = createRecordingCodeHost({});
    host.allow('push');
    host.allow('openDraftPr');
    checkout = home;
    expect((await cli(['dev-init', '--sample', 'todo-v0'])).exitCode).toBe(0);
    checkout = join(home, 'cache', 'sandbox', 'todo-app');
    git(checkout, 'remote', 'add', 'origin', 'https://example.invalid/example-org/example-frontend.git');
    editConfig((text) => text.replace('  test: npm test\n', '  test: npm test\n  test_report: coverage/junit.xml\n'));
    await approvePlan(BUG_PLAN);
    requests.length = 0;
    commands.length = 0;
  });

  afterEach(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(home, { recursive: true, force: true });
  });

  return {
    requests,
    commands,
    cli,
    home: () => home,
    plan,
    approvePlan,
    editConfig,
    deps: () => deps,
    /** The calls the code host saw. */
    hostCalls: () => host.calls,
    run: (steps: Steps, answers: Answers | GateRunner, args: string[] = []) =>
      cli(['run', 'FE-123', ...args], { run: createRunCommand({ ...options(steps), ...building(runnerOf(answers)) }) }),
    resume: (steps: Steps, answers: Answers | GateRunner) =>
      cli(['resume', 'FE-123'], { resume: createResumeCommand({ deps, runtime: worker(steps), ...building(runnerOf(answers)) }) }),
  };
}
