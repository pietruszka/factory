import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { parse, stringify } from 'yaml';

import { createApproveCommand } from '../../src/cli/approve.js';
import { createPlanCommand, type PlanCommandOptions } from '../../src/cli/plan.js';
import { createRunCommand } from '../../src/cli/run.js';
import type { GateRunner } from '../../src/gates/gate.js';
import { createFakeBrowserDriver } from '../../src/ports/browser-session.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createPosixProcessTable } from '../../src/ports/process-table.js';
import { createFakeSpawner, createPosixSpawner } from '../../src/ports/spawner.js';
import { createRecordingTicketSource, type Ticket } from '../../src/ports/ticket-source.js';
import { createFakeUiBrowser } from '../../src/ports/ui-browser.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { parseEnvelope, type CliRun } from '../support/cli-harness.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, type WorkerScenario } from '../support/fake-worker.js';
import { m3Box } from '../support/m3-exit.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { REPO_ROOT } from '../support/todo-sandbox.js';
import { git } from '../support/work-repo.js';

const IMAGES = join(REPO_ROOT, 'test', 'fixtures', 'sandbox');
const MOCKUP = join(IMAGES, 'todo-v2-mockup.png');
const EXISTING_TEST = 'src/todos.test.ts::todos > toggles only the todo with the given id';
const JUNIT =
  '<testsuites><testsuite name="src/todos.test.ts"><testcase classname="src/todos.test.ts" name="todos &gt; toggles only the todo with the given id"/></testsuite></testsuites>';
const CHORE: Ticket = {
  key: 'TODO-9',
  summary: 'Bump eslint to 9.39.6',
  description: 'Bump the dev dependency `eslint` from `9.39.5` to `9.39.6` in `package.json`.',
  acceptanceCriteria: '- The existing tests pass with eslint 9.39.6',
  status: 'To Do',
  labels: ['chore'],
};
const TICKETS = JSON.parse(readFileSync(join(REPO_ROOT, 'scripts', 'sandbox', 'todo-app', 'tickets.json'), 'utf8')) as Ticket[];
const UI_TICKET = TICKETS.find(({ key }) => key === 'TODO-3')!;

const plan = (paths: string[], check: string, goal: string): WorkerScenario => ({
  edits: [
    {
      path: 'plan.md',
      content: `---\nallowed_paths:\n${paths.map((path) => `  - ${path}\n`).join('')}deny_paths: []\nac_checks:\n  - ac: 1\n    ${check}\nopen_questions: []\n---\n\n# Goal\n\n${goal}\n`,
    },
  ],
  costUsd: 0,
});
const CHORE_PLAN = plan(['package.json', 'package-lock.json'], `test: "${EXISTING_TEST}"`, 'Bump eslint.');
const UI_PLAN = plan(['src/App.css'], 'manual: "compared with the mockup"', 'Match the mockup.');
const APPROVE: WorkerScenario = { final: { json: { verdict: 'approve', criteria: [{ ac: 1, status: 'met' }], findings: [] } }, costUsd: 0 };
const EXPLORE: WorkerScenario = { final: { json: { actions: [], verdicts: [{ ac: 1, verdict: 'seen', note: '' }] } }, costUsd: 0 };

const boxes: Array<ReturnType<typeof m3Box>> = [];
afterEach(() => {
  for (const box of boxes.splice(0)) {
    box.restore();
    box.remove();
  }
});

interface Task {
  sample: 'todo-v0' | 'todo-v2';
  ticket: Ticket;
  plan: WorkerScenario;
  /** What a builder step changes in the worktree. */
  edit?: (stepId: string, worktree: string) => void;
  takenPorts?: number[];
}

/** One sample task in a throwaway home, driven with the real commands. Fake worker, gates, hosts, dev server and browser. */
async function arrange(task: Task) {
  const deps = createFakeDeps();
  const host = createRecordingCodeHost({});
  host.allow('push');
  host.allow('openDraftPr');
  const steps: string[] = [];
  const gates: string[] = [];
  const spawner = createFakeSpawner({ open: true });
  // The stored screenshot is what todo-v2 renders, so it is the answer until the worktree's heading has the approved colour.
  const browser = createFakeUiBrowser({
    takenPorts: task.takenPorts,
    write: (path) => {
      const css = readFileSync(join(String(spawner.requests.at(-1)?.cwd), 'src', 'App.css'), 'utf8');
      writeFileSync(path, readFileSync(css.includes('#e6e6e6') ? join(IMAGES, 'todo-v2-screenshot.png') : MOCKUP));
    },
  });
  const gateRun: GateRunner = (command, { cwd }) => {
    gates.push(command);
    if (command.startsWith('npm test')) {
      mkdirSync(join(cwd, 'coverage'), { recursive: true });
      writeFileSync(join(cwd, 'coverage', 'junit.xml'), JUNIT);
    }
    return Promise.resolve({ exitCode: 0, output: '', timedOut: false });
  };
  const options: PlanCommandOptions = {
    deps,
    source: createRecordingTicketSource({ tickets: { [task.ticket.key]: task.ticket } }),
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    runtime: () => {
      const processTable = createPosixProcessTable();
      const posix = createPosixSpawner({ processTable, deps });
      const play = (scenario: WorkerScenario) => createFakeWorkerRuntime({ scenario, spawner: posix, processTable, deps });
      return {
        ...play({}),
        start: (request) => {
          steps.push(request.stepId);
          if (request.stepId === 'plan') return play(task.plan).start(request);
          if (request.stepId === 'review-1') return play(APPROVE).start(request);
          if (request.stepId === 'explore-1') return play(EXPLORE).start(request);
          // The sample's lockfile is too long for the fake worker's command line, so the edit is made here.
          task.edit?.(request.stepId, request.cwd);
          return play({ costUsd: 0 }).start(request);
        },
      };
    },
  };
  const box = m3Box({
    plan: createPlanCommand(options),
    approve: createApproveCommand({ deps }),
    run: createRunCommand({
      ...options,
      cost: { rateTable: {}, minutes: 45, expectedUsage: [] },
      codeHost: host,
      installRun: () => Promise.resolve({ exitCode: 0 }),
      gateRun,
      ui: { spawner, browser, pages: createFakeBrowserDriver() },
    }),
  });
  boxes.push(box);
  const home = join(box.root, 'home');
  const checkout = join(home, 'cache', 'sandbox', 'todo-app');
  const factory = async (cwd: string, ...args: string[]): Promise<CliRun> => {
    await box.factory([...args, '--json'], cwd, box.env);
    return box.runs.at(-1)!;
  };
  expect((await factory(home, 'dev-init', '--sample', task.sample)).exitCode).toBe(0);
  git(checkout, 'remote', 'add', 'origin', 'https://example.invalid/example-org/sandbox.git');
  const config = join(home, 'repos', 'todo-app.yaml');
  const repo = parse(readFileSync(config, 'utf8')) as { gates: Record<string, string> };
  writeFileSync(config, stringify({ ...repo, gates: { ...repo.gates, build: 'npm run build' } }));

  return {
    steps,
    gates,
    host,
    spawner,
    query: box.query,
    privateFile: (path: string) => readFileSync(join(box.root, 'home-private', path), 'utf8'),
    runFile: (path: string) => {
      const runId = String(box.query('SELECT run_id FROM runs')[0]?.run_id);
      return readFileSync(join(openRunFolder(process.env, { repo: 'todo-app', ticket: task.ticket.key }).run(runId).path, path), 'utf8');
    },
    plan: (...args: string[]) => factory(checkout, 'plan', task.ticket.key, ...args),
    /** Plan, approve and run, up to the first command that does not exit 0. */
    drive: async (...planArgs: string[]) => {
      const planned = await factory(checkout, 'plan', task.ticket.key, ...planArgs);
      expect(planned.exitCode, planned.stdout).toBe(0);
      expect((await factory(checkout, 'approve', task.ticket.key)).exitCode).toBe(0);
      return factory(checkout, 'run', task.ticket.key);
    },
  };
}

const errorOf = (run: CliRun) => parseEnvelope(run).errors[0];

/** Bumps packages of the sample's own manifest and lockfile. */
const bump = (versions: Record<string, string>) => (_stepId: string, worktree: string) => {
  const manifest = join(worktree, 'package.json');
  const lockfile = join(worktree, 'package-lock.json');
  const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as { devDependencies: Record<string, string> };
  const lock = JSON.parse(readFileSync(lockfile, 'utf8')) as { packages: Record<string, { version: string; devDependencies: Record<string, string> }> };
  pkg.devDependencies.eslint = '9.39.6';
  lock.packages['']!.devDependencies.eslint = '9.39.6';
  for (const [name, version] of Object.entries(versions)) lock.packages[`node_modules/${name}`]!.version = version;
  writeFileSync(manifest, `${JSON.stringify(pkg, null, 2)}\n`);
  writeFileSync(lockfile, `${JSON.stringify(lock, null, 2)}\n`);
};

describe('flow H on the sample', () => {
  test('H-1: a dev-dependency bump goes from ticket to chore draft with the existing tests as its spec', async () => {
    const chore = await arrange({ sample: 'todo-v0', ticket: CHORE, plan: CHORE_PLAN, edit: bump({ eslint: '9.39.6' }) });

    const ran = await chore.drive();

    expect(ran.exitCode, ran.stdout).toBe(0);
    expect(chore.query('SELECT flow, tier, status FROM runs')).toEqual([{ flow: 'H', tier: 'T0', status: 'passed' }]);
    expect(chore.steps).toEqual(['plan', 'build', 'review-1']);
    expect(chore.gates).toEqual([
      'npm run lint',
      'npm run typecheck',
      'npm test -- --reporter=default --reporter=junit --outputFile.junit=coverage/junit.xml',
      'npm run build',
    ]);
    expect(chore.query("SELECT gate, item, ok FROM check_rows WHERE gate IN ('ac_check', 'lockfile') ORDER BY id")).toEqual([
      { gate: 'ac_check', item: 'ac-1', ok: 1 },
      { gate: 'lockfile', item: 'package-lock.json', ok: 1 },
    ]);
    expect(chore.host.calls.map((call) => call.method)).toEqual(['push', 'openDraftPr']);
    expect(chore.host.calls[1]?.args).toMatchObject({ title: 'chore(TODO-9): Bump eslint to 9.39.6' });
  });

  test('H-2: a lockfile that also changes another package stops needs_human, names it and opens no draft', async () => {
    const chore = await arrange({ sample: 'todo-v0', ticket: CHORE, plan: CHORE_PLAN, edit: bump({ eslint: '9.39.6', vitest: '3.2.8' }) });

    const ran = await chore.drive();

    expect(ran.exitCode, ran.stdout).toBe(1);
    expect(errorOf(ran)).toMatchObject({
      code: 'verify_failed',
      message: 'Verifiers for TODO-9 failed on lockfile: package-lock.json: unintended packages: vitest.',
    });
    expect(chore.steps).toEqual(['plan', 'build', 'verify-fix-1', 'verify-fix-2']);
    expect(chore.query('SELECT status FROM runs')).toEqual([{ status: 'needs_human' }]);
    expect(chore.host.calls).toEqual([]);
  });

  test.each([
    ['a major bump', 'Bump `eslint` from `9.x` to `10.0.0`.', 'A major version bump is T2, so flow H refuses it.'],
    ['a runtime dependency', 'Add `react-query` to `dependencies`.', 'A runtime dependency change is T2, so flow H refuses it.'],
    ['a new package', 'Add a new package.', 'A new package is T2, so flow H refuses it.'],
  ])('H-3: %s is refused at T2 before any worker or worktree', async (_name, description, message) => {
    const chore = await arrange({ sample: 'todo-v0', ticket: { ...CHORE, summary: 'Update packages', description }, plan: CHORE_PLAN });

    const planned = await chore.plan();

    expect(planned.exitCode, planned.stdout).toBe(2);
    expect(errorOf(planned)).toMatchObject({ code: 'route_refused', message });
    expect(chore.query('SELECT flow, tier, status FROM runs')).toEqual([{ flow: 'H', tier: 'T2', status: 'refused' }]);
    expect(chore.steps).toEqual([]);
    expect(chore.query("SELECT id FROM events WHERE type = 'worktree_created'")).toEqual([]);
  });
});

describe('the todo-v2 UI task with its mockup', () => {
  // The expected region stays in the private sibling (D-13), so these compare to true or false and print no region.
  test('the planted difference fails the mockup check in the expected region, and the fixed page passes', async () => {
    const task = await arrange({
      sample: 'todo-v2',
      ticket: UI_TICKET,
      plan: UI_PLAN,
      edit: (stepId, worktree) => {
        const file = join(worktree, 'src', 'App.css');
        const css = readFileSync(file, 'utf8');
        writeFileSync(file, stepId === 'build' ? css.replace('28rem', '29rem') : css.replace('#e6e6e6', '#1a1a1a'));
      },
    });

    const ran = await task.drive('--mockup', MOCKUP);

    expect(ran.exitCode).toBe(0);
    expect(task.steps).toEqual(['plan', 'build', 'verify-fix-1', 'review-1', 'explore-1']);
    const { regions: expected } = JSON.parse(task.privateFile('todo-v2/expected-region.json')) as { regions: string[] };
    const { regions } = JSON.parse(task.runFile('verify/regions-verify-1.json')) as { regions: Array<{ region: string; ok: boolean }> };
    const failed = regions.filter(({ ok }) => !ok).map(({ region }) => region);
    expect(failed.join() === expected.join()).toBe(true);
    expect(expected.every((region) => task.runFile('prompts/verify-fix-1.md').includes(`${region}: `))).toBe(true);
    expect(task.runFile('verify/diff-verify-1.png').slice(1, 4)).toBe('PNG');
    expect(task.query("SELECT status FROM events WHERE type = 'verifier' AND payload_json LIKE '%mockup%' ORDER BY id")).toEqual([{ status: 'failed' }, { status: 'ok' }]);
    expect(task.host.calls.map((call) => call.method)).toEqual(['push', 'openDraftPr']);
  });

  test('a run that stops after a mockup fix keeps the fixed diff for the reviewer of a resume', async () => {
    const takenPorts: number[] = [];
    const task = await arrange({
      sample: 'todo-v2',
      ticket: UI_TICKET,
      plan: UI_PLAN,
      takenPorts,
      edit: (stepId, worktree) => {
        const file = join(worktree, 'src', 'App.css');
        const css = readFileSync(file, 'utf8');
        if (stepId === 'verify-fix-1') takenPorts.push(5199);
        writeFileSync(file, stepId === 'build' ? css.replace('28rem', '29rem') : css.replace('29rem', '30rem'));
      },
    });

    const ran = await task.drive('--mockup', MOCKUP);

    expect(errorOf(ran)).toMatchObject({ code: 'verify_failed' });
    expect(task.steps).toEqual(['plan', 'build', 'verify-fix-1']);
    expect(task.runFile('evidence/diff.patch')).toContain('30rem');
  });

  test('a taken ui.port stops the run needs_human and names the port', async () => {
    const task = await arrange({
      sample: 'todo-v2',
      ticket: UI_TICKET,
      plan: UI_PLAN,
      edit: (_stepId, worktree) => writeFileSync(join(worktree, 'src', 'App.css'), '.app {}\n'),
      takenPorts: [5199],
    });

    const ran = await task.drive('--mockup', MOCKUP);

    expect(ran.exitCode, ran.stdout).toBe(1);
    expect(errorOf(ran)).toMatchObject({
      code: 'verify_failed',
      message: 'The UI of TODO-3 was not captured: Port 5199 (ui.port) is already taken, so the dev server was not started.',
    });
    expect(task.spawner.requests).toEqual([]);
    expect(task.query('SELECT status FROM runs')).toEqual([{ status: 'needs_human' }]);
    expect(task.host.calls).toEqual([]);
  });
});
