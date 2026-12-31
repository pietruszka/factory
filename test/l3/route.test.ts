import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { parse, stringify } from 'yaml';

import { runCli, type RunCliOptions } from '../../src/cli/main.js';
import { createPlanCommand } from '../../src/cli/plan.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLogReadOnly } from '../../src/event-log/open.js';
import { createRunFolder } from '../../src/run-folder/create.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { intakeTicket } from '../../src/run-folder/intake.js';
import type { TicketKey } from '../../src/platform/ticket-key.js';
import { createRecordingTicketSource, type Ticket } from '../../src/ports/ticket-source.js';
import { openSession } from '../../src/session/session.js';
import { writeReport } from '../../src/run-folder/report.js';
import { runFolderPath } from '../../src/run-folder/path.js';
import { worktreePath } from '../../src/worktree/path.js';
import { parseEnvelope, type CliRun } from '../support/cli-harness.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, loadScenario } from '../support/fake-worker.js';
import { catalogSpy } from '../support/preflight.js';
import { scopeConfig } from '../support/write-scope.js';

const SCENARIOS = join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios');
const INIT_NEXT = 'Run `factory init` from the work-repo checkout to write starter risk_tiers.';
const Q1 = 'What should be true when this ticket is done?';
const Q2 = 'Which existing behaviour must stay the same?';
const Q3 = 'How can a tester see that it worked, without reading the diff?';

const createdHomes: string[] = [];
let previousFactoryHome: string | undefined;

afterEach(() => {
  if (previousFactoryHome === undefined) {
    delete process.env.FACTORY_HOME;
  } else {
    process.env.FACTORY_HOME = previousFactoryHome;
    previousFactoryHome = undefined;
  }
  for (const home of createdHomes.splice(0)) {
    rmSync(home, { recursive: true, force: true });
  }
});

async function capture(
  argv: string[],
  overrides: Partial<Omit<RunCliOptions, 'argv' | 'stdout' | 'stderr'>> = {},
): Promise<CliRun> {
  let stdout = '';
  let stderr = '';
  const exitCode = await runCli({
    processVersion: 'v22.13.0',
    runGitVersion: async () => 'git version 2.40.0',
    packageVersion: '0.0.0-test',
    ...overrides,
    argv,
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
  });
  return { exitCode, stdout, stderr };
}

function query(sql: string, ...params: Array<string | number | null>): Array<Record<string, unknown>> {
  const reader = openEventLogReadOnly({ env: process.env });
  try {
    return reader.query(sql, ...params);
  } finally {
    reader.close();
  }
}

/** Marked throwaway FACTORY_HOME with the unpacked sample. Never the real factory home. */
async function arrange(): Promise<{ factoryHome: string; checkout: string; repoFile: string }> {
  previousFactoryHome ??= process.env.FACTORY_HOME;
  const factoryHome = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-route-l3-')));
  createdHomes.push(factoryHome);
  writeFileSync(join(factoryHome, '.factory-dev-home'), 'factory dev home marker\n');
  writeFileSync(join(factoryHome, 'config.yaml'), `version: 1\n\n${renderModelsSectionYaml()}\n`);
  process.env.FACTORY_HOME = factoryHome;
  const unpacked = await capture(['dev-init', '--sample', 'todo-v0', '--json'], { cwd: factoryHome });
  expect(unpacked.exitCode, unpacked.stderr).toBe(0);
  return {
    factoryHome,
    checkout: join(factoryHome, 'cache', 'sandbox', 'todo-app'),
    repoFile: join(factoryHome, 'repos', 'todo-app.yaml'),
  };
}

function ticket(key: string, overrides: Partial<Ticket> = {}): Ticket {
  return {
    key,
    summary: 'Example summary',
    description: '`src/todos.ts`',
    acceptanceCriteria: 'Example criteria',
    status: 'To Do',
    ...overrides,
  };
}

interface Box {
  factoryHome: string;
  checkout: string;
  /** Shared by every plan in the test, so run ids do not repeat in one home. */
  deps: ReturnType<typeof createFakeDeps>;
  /** Worker runtimes built; zero when the router stopped the run. */
  runtimes: { count: number };
  /** Environment probe calls; zero when preflight never ran. */
  probes: { count: number };
  /** Every call to the ticket system, in order. The port has no write method. */
  ticketCalls: string[];
}

async function plan(box: Box, tickets: Ticket[], key: string): Promise<CliRun> {
  const tempDir = join(box.factoryHome, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  const source = createRecordingTicketSource({ tickets: Object.fromEntries(tickets.map((t) => [t.key, t])) });
  const planned = await capture(['plan', key, '--json'], {
    cwd: box.checkout,
    commands: {
      plan: createPlanCommand({
        deps: box.deps,
        source,
        runtime: ({ deps, log, spawner, processTable }) => {
          box.runtimes.count += 1;
          return createFakeWorkerRuntime({
            scenario: loadScenario(join(SCENARIOS, tickets.some((t) => t.labels?.includes('bug')) ? 'plan-only-bug.json' : 'plan-only.json')),
            spawner,
            processTable,
            deps,
            eventLog: log,
          });
        },
        model: 'test-model',
        probe: {
          processVersion: 'v24.1.0',
          runGitVersion: async () => {
            box.probes.count += 1;
            return 'git version 2.47.1';
          },
        },
        loadCatalog: catalogSpy().loadCatalog,
        writeScope: { config: scopeConfig(), tempDir },
      }),
    },
  });
  box.ticketCalls.push(...source.calls.map((call) => `${call.method} ${call.key}`));
  return planned;
}

async function arrangeBox(): Promise<Box & { repoFile: string }> {
  const home = await arrange();
  return { ...home, deps: createFakeDeps(), runtimes: { count: 0 }, probes: { count: 0 }, ticketCalls: [] };
}

const errorOf = (run: CliRun) =>
  parseEnvelope(run) as unknown as {
    next_command: string | null;
    errors: Array<{ code: string; message: string; next?: string; where?: string }>;
  };

const runRow = (key: string) => query('SELECT run_id, flow, tier, status FROM runs WHERE ticket = ?', key)[0];

function routePayload(key: string): Record<string, unknown> {
  const rows = query(
    "SELECT payload_json FROM events WHERE type = 'route' AND run_id = (SELECT run_id FROM runs WHERE ticket = ?)",
    key,
  );
  expect(rows).toHaveLength(1);
  return JSON.parse(String(rows[0]?.payload_json)) as Record<string, unknown>;
}

function expectNoWorktreeOrWorker(box: Box, key: string): void {
  expect(box.runtimes.count).toBe(0);
  expect(box.probes.count).toBe(0);
  expect(existsSync(worktreePath(process.env, 'todo-app', key, 'run-1'))).toBe(false);
}

describe('factory plan routes before planning', () => {
  test('a flow A ticket at T1 is routed, recorded and reaches awaiting_approval', async () => {
    const box = await arrangeBox();
    const planned = await plan(box, [ticket('FE-123')], 'FE-123');

    expect(planned.exitCode, planned.stderr).toBe(0);
    expect(parseEnvelope(planned)).toMatchObject({
      ok: true,
      next_command: 'factory approve FE-123',
      data: { status: 'awaiting_approval', ticket: 'FE-123' },
    });
    expect(runRow('FE-123')).toMatchObject({ flow: 'A', tier: 'T1', status: 'awaiting_approval' });
    expect(routePayload('FE-123')).toEqual({
      flow: 'A',
      tier: 'T1',
      size: 'S',
      clarity: 'clear',
      ui_involvement: 'none',
      contract_need: 'none',
      rule: 'default:A+tier:T1',
      decision: 'accept',
      reason: 'Flow A at T1.',
      next: 'factory approve FE-123',
      paths: ['src/todos.ts'],
    });
    const folder = runFolderPath(process.env, 'todo-app', 'FE-123');
    const runId = String(runRow('FE-123')?.run_id);
    expect(existsSync(join(folder, 'runs', runId, 'report.md'))).toBe(false);

    const reader = openEventLogReadOnly({ env: process.env });
    try {
      writeReport({
        env: process.env,
        log: reader,
        runId,
        worktreePath: worktreePath(process.env, 'todo-app', 'FE-123', runId),
      });
    } finally {
      reader.close();
    }
    const lines = readFileSync(join(folder, 'runs', runId, 'report.md'), 'utf8').split('\n');
    expect(lines).toContain('- **Flow:** A');
    expect(lines).toContain('- **Tier:** T1');
    expect(lines).toContain('- **Rule:** default:A+tier:T1');
  });

  test('empty and missing risk_tiers are refused before any worktree', async () => {
    const box = await arrangeBox();
    const config = parse(readFileSync(box.repoFile, 'utf8')) as Record<string, unknown>;
    config.risk_tiers = {};
    writeFileSync(box.repoFile, stringify(config));
    const tickets = [ticket('FE-123')];

    for (const attempt of ['empty', 'missing']) {
      if (attempt === 'missing') {
        delete config.risk_tiers;
        writeFileSync(box.repoFile, stringify(config));
      }
      const planned = await plan(box, tickets, 'FE-123');
      expect(planned.exitCode, attempt).toBe(2);
      const envelope = errorOf(planned);
      expect(envelope.next_command).toBe('factory init');
      expect(envelope.errors[0]).toMatchObject({ code: 'route_refused', next: INIT_NEXT });
      expect(envelope.errors[0]?.message).toContain('risk_tiers');
      expect(runRow('FE-123')?.status).toBe('refused');
      expect(routePayload('FE-123').rule).toBe('risk_tiers_missing');
      expectNoWorktreeOrWorker(box, 'FE-123');
    }
  });

  test('a clear ticket that names no path and has no flow C run is refused as T2 (FAC-268)', async () => {
    const box = await arrangeBox();
    const planned = await plan(box, [ticket('FE-123', { description: 'The list is blank.' })], 'FE-123');

    expect(planned.exitCode).toBe(2);
    expect(errorOf(planned).errors[0]).toMatchObject({ code: 'route_refused', message: 'Tier T2 is refused.' });
    expect(runRow('FE-123')).toMatchObject({ tier: 'T2', status: 'refused' });
    expectNoWorktreeOrWorker(box, 'FE-123');
  });

  test('a T2 path is refused with one line and a next action', async () => {
    const box = await arrangeBox();
    const planned = await plan(box, [ticket('FE-123', { description: '`package.json`' })], 'FE-123');

    expect(planned.exitCode).toBe(2);
    expect(errorOf(planned).errors[0]).toMatchObject({
      code: 'route_refused',
      message: 'Tier T2 is refused.',
      next: 'M2 accepts flow A or E at T0 or T1 only.',
    });
    expect(runRow('FE-123')).toMatchObject({ tier: 'T2', status: 'refused' });
    expectNoWorktreeOrWorker(box, 'FE-123');
  });

  test('flows D and G are refused by letter', async () => {
    const box = await arrangeBox();
    const letters = ['D', 'G'];
    const tickets = letters.map((letter, index) =>
      ticket(`FE-30${index + 1}`, { labels: [`flow-${letter.toLowerCase()}`] }),
    );

    for (const [index, letter] of letters.entries()) {
      const key = `FE-30${index + 1}`;
      const planned = await plan(box, tickets, key);
      expect(planned.exitCode, key).toBe(2);
      expect(errorOf(planned).errors[0]).toMatchObject({ code: 'route_refused', message: `Flow ${letter} is refused.` });
      expect(runRow(key)).toMatchObject({ flow: letter, status: 'refused' });
    }
    expect(routePayload('FE-301').contract_need).toBe('contract');
    expectNoWorktreeOrWorker(box, 'FE-301');
  });

  test('an epic is refused, and a large story or a flow-b label is planned as flow A (FAC-327)', async () => {
    const box = await arrangeBox();
    const refused = await plan(box, [ticket('FE-123', { labels: ['epic'] })], 'FE-123');
    expect(refused.exitCode).toBe(2);
    expect(errorOf(refused).errors[0]).toMatchObject({ code: 'route_refused', message: 'Epics are not supported yet.' });
    expect(routePayload('FE-123')).toMatchObject({ rule: 'label:epic+tier:T1', decision: 'refused' });
    expectNoWorktreeOrWorker(box, 'FE-123');

    const large = { summary: 'A large story', labels: ['flow-b'] };
    const planned = await plan(box, [ticket('FE-124', large)], 'FE-124');
    expect(planned.exitCode, planned.stderr).toBe(0);
    expect(runRow('FE-124')).toMatchObject({ flow: 'A', status: 'awaiting_approval' });
    expect(routePayload('FE-124')).toMatchObject({ rule: 'default:A+tier:T1', decision: 'accept' });
  });

  test('flow E at T1 plans and reaches awaiting_approval', async () => {
    const box = await arrangeBox();
    const planned = await plan(box, [ticket('FE-123', { labels: ['bug'] })], 'FE-123');

    expect(planned.exitCode, planned.stderr).toBe(0);
    expect(parseEnvelope(planned)).toMatchObject({
      ok: true,
      next_command: 'factory approve FE-123',
      data: { status: 'awaiting_approval', ticket: 'FE-123' },
    });
    expect(runRow('FE-123')).toMatchObject({ flow: 'E', tier: 'T1', status: 'awaiting_approval' });
    expect(routePayload('FE-123')).toMatchObject({
      flow: 'E',
      tier: 'T1',
      rule: 'label:bug+tier:T1',
      decision: 'accept',
      reason: 'Flow E at T1.',
      next: 'factory approve FE-123',
    });
  });

  test('flow F is refused and names factory review', async () => {
    const box = await arrangeBox();
    const planned = await plan(box, [ticket('FE-312', { labels: ['review'] })], 'FE-312');

    expect(planned.exitCode, planned.stderr).toBe(2);
    expect(errorOf(planned).errors[0]).toMatchObject({
      code: 'route_refused',
      message: 'Flow F is refused.',
      next: 'factory review <PR>',
    });
    expect(runRow('FE-312')).toMatchObject({ flow: 'F', status: 'refused' });
    expectNoWorktreeOrWorker(box, 'FE-312');
  });

  test('a T0 chore plans as flow H and reaches awaiting_approval (FAC-242)', async () => {
    const box = await arrangeBox();
    const description = 'Bump the dev dependency `eslint` from `9.39.5` to `9.39.6` in `package.json`.';
    const planned = await plan(box, [ticket('FE-313', { labels: ['chore'], description })], 'FE-313');

    expect(planned.exitCode, planned.stderr).toBe(0);
    expect(parseEnvelope(planned)).toMatchObject({ next_command: 'factory approve FE-313' });
    expect(runRow('FE-313')).toMatchObject({ flow: 'H', tier: 'T0', status: 'awaiting_approval' });
  });

  test('a risky or T1 chore is refused before any worktree (FAC-242)', async () => {
    const box = await arrangeBox();
    const cases = [
      ['FE-314', 'Bump `eslint` from `9.x` to `10.0.0`.', 'A major version bump is T2, so flow H refuses it.'],
      ['FE-315', 'Add `react-query` to `dependencies`.', 'A runtime dependency change is T2, so flow H refuses it.'],
      ['FE-316', 'Add a new package.', 'A new package is T2, so flow H refuses it.'],
      ['FE-317', '`src/todos.ts`', 'H runs only at T0.'],
    ] as const;
    const tickets = cases.map(([key, description]) => ticket(key, { labels: ['chore'], description }));

    for (const [key, , message] of cases) {
      const planned = await plan(box, tickets, key);
      expect(planned.exitCode, key).toBe(2);
      expect(errorOf(planned).errors[0]).toMatchObject({ code: 'route_refused', message });
    }
    expectNoWorktreeOrWorker(box, 'FE-314');
  });

  test('a ticket that needs flow C is recorded as flow C and refused before any worktree, with no ticket write (FAC-254)', async () => {
    const box = await arrangeBox();
    const lead = 'needs an approved Flow C run before it is built.';
    const cases = [
      ['FE-601', { acceptanceCriteria: 'It works well.' }, `FE-601 ${lead} The acceptance criteria are vague (\`works well\`).`],
      ['FE-602', { description: '`src/app.css`' }, `FE-602 ${lead} The ticket changes UI files and has no approved mockup.`],
      ['FE-603', { acceptanceCriteria: 'tbd', labels: ['flow-a'] }, `FE-603 ${lead} The acceptance criteria are vague (\`tbd\`).`],
      ['FE-604', { acceptanceCriteria: 'tbd', labels: ['bug'] }, `FE-604 ${lead} The acceptance criteria are vague (\`tbd\`).`],
    ] as const;
    const tickets = cases.map(([key, overrides]) => ticket(key, { ...overrides, labels: 'labels' in overrides ? [...overrides.labels] : [] }));

    for (const [key, , message] of cases) {
      const planned = await plan(box, tickets, key);
      expect(planned.exitCode, key).toBe(2);
      expect(errorOf(planned)).toMatchObject({ next_command: `factory refine ${key}`, errors: [{ code: 'route_refused', message }] });
      expect(runRow(key)).toMatchObject({ flow: 'C', status: 'refused' });
      expect(routePayload(key)).toMatchObject({ flow: 'C', decision: 'refused' });
      expectNoWorktreeOrWorker(box, key);
    }
    expect(box.ticketCalls).toEqual(['fetchTicket FE-601', 'fetchTicket FE-602', 'fetchTicket FE-603', 'fetchTicket FE-604']);
  });

  test('a flow C run lets the ticket plan as flow A only once it is approved (FAC-254)', async () => {
    const box = await arrangeBox();
    const tickets = [ticket('FE-605', { acceptanceCriteria: 'It works well.' }), ticket('FE-606', { acceptanceCriteria: 'It works well.' })];
    const session = openSession({ env: process.env, deps: box.deps, factoryVersion: '0.0.0-test', create: true });
    try {
      const run = session.startRun({
        repo: 'todo-app' as Parameters<typeof session.startRun>[0]['repo'],
        ticket: 'FE-605',
        flow: 'C',
        base_commit: 'abc1234',
        config_hash: '0123456789abcdef'.repeat(4),
        factory_version: '0.0.0-test',
      });
      for (const to of ['routing', 'context', 'grilling', 'mockup', 'awaiting_mockup_approval'] as const) run.transition(to);

      expect(errorOf(await plan(box, tickets, 'FE-605')).errors[0]?.message).toContain('is awaiting_mockup_approval, not approved');
      // What the refine pass and the approval leave behind: `factory plan` reads them (FAC-259).
      const folder = openRunFolder(process.env, { repo: 'todo-app', ticket: 'FE-605' }).run(run.runId);
      createRunFolder({ env: process.env, repo: 'todo-app', ticket: 'FE-605', workRepoPath: box.checkout });
      folder.create();
      await intakeTicket({ env: process.env, repo: 'todo-app', ticket: 'FE-605' as TicketKey, runId: run.runId, source: createRecordingTicketSource({ tickets: { 'FE-605': tickets[0]! } }) });
      writeFileSync(folder.decisions.path, '# Decisions: FE-605\n');
      writeFileSync(folder.refinedAcs.path, '# Refined acceptance criteria: FE-605\n');
      const criteria = ['First.', 'Second.'].map((text) => ({ text, check: 'test', how: 'Look.' }));
      writeFileSync(folder.grill.path, JSON.stringify({ answers: [], defaults: [], questions: [], criteria, risks: [], out_of_scope: [], ui: false }));
      session.log.appendEvent({ run_id: run.runId, type: 'mockup_pause', payload: { approver: 'user', questions: [], mockup: null } });
      run.transition('approved');
    } finally {
      session.close();
    }

    const planned = await plan(box, tickets, 'FE-605');
    expect(planned.exitCode, planned.stderr).toBe(0);
    expect(query("SELECT flow, status FROM runs WHERE ticket = 'FE-605' ORDER BY rowid")).toEqual([
      { flow: 'C', status: 'approved' },
      { flow: 'A', status: 'awaiting_approval' },
    ]);
    expect((await plan(box, tickets, 'FE-606')).exitCode).toBe(2);
  });

  test('empty acceptance criteria of a chore stop with the questions and leave no run folder', async () => {
    const box = await arrangeBox();
    const planned = await plan(box, [ticket('FE-123', { acceptanceCriteria: '', labels: ['chore'] })], 'FE-123');

    expect(planned.exitCode).toBe(1);
    const error = errorOf(planned).errors[0];
    expect(error?.code).toBe('route_questions');
    for (const question of [Q1, Q2, Q3]) {
      expect(error?.message).toContain(question);
    }
    expect(runRow('FE-123')?.status).toBe('needs_human');
    expectNoWorktreeOrWorker(box, 'FE-123');
    expect(existsSync(runFolderPath(process.env, 'todo-app', 'FE-123'))).toBe(false);
  });

  test('a deployed-only bug stops before preflight, worktree and worker, and status says why (FAC-126)', async () => {
    const box = await arrangeBox();
    const tickets = [
      ticket('FE-501', { labels: ['bug', 'deployed-only'] }),
      ticket('FE-502', { labels: ['bug'], description: 'Fails only on staging.' }),
    ];
    const next = 'Attach evidence with factory plan FE-501 --replace --evidence <file>, or handle it by hand and run factory abandon FE-501.';

    const planned = await plan(box, tickets, 'FE-501');
    expect(planned.exitCode, planned.stderr).toBe(1);
    expect(errorOf(planned).errors[0]).toMatchObject({ code: 'route_deployed_only', next });
    expect(runRow('FE-501')).toMatchObject({ flow: 'E', status: 'needs_human' });
    expect(routePayload('FE-501').rule).toBe('deployed-only:label:deployed-only');
    expectNoWorktreeOrWorker(box, 'FE-501');
    expect(existsSync(runFolderPath(process.env, 'todo-app', 'FE-501'))).toBe(false);

    expect(errorOf(await plan(box, tickets, 'FE-502')).errors[0]?.message).toContain('`only on staging`');

    const status = await capture(['status', 'FE-501'], { cwd: box.checkout });
    for (const text of ['needs_human', 'deployed-only:label:deployed-only', next]) {
      expect(status.stdout).toContain(text);
    }
  });

  test('status shows the rule and the next action for one ticket', async () => {
    const box = await arrangeBox();
    const tickets = [
      ticket('FE-401', { description: '`package.json`' }),
      ticket('FE-402', { acceptanceCriteria: '', labels: ['chore'], description: '`package.json`' }),
    ];
    expect((await plan(box, tickets, 'FE-401')).exitCode).toBe(2);
    expect((await plan(box, tickets, 'FE-402')).exitCode).toBe(1);

    const refused = await capture(['status', 'FE-401'], { cwd: box.checkout });
    for (const text of ['refused', 'default:A+tier:T2', 'Next: factory run FE-401']) {
      expect(refused.stdout).toContain(text);
    }
    expect(refused.stdout).not.toContain('M2 accepts flow A or E at T0 or T1 only.');
    const questions = await capture(['status', 'FE-402'], { cwd: box.checkout });
    for (const text of ['needs_human', 'label:chore+tier:T0', Q1]) {
      expect(questions.stdout).toContain(text);
    }

    const json = await capture(['status', 'FE-401', '--json'], { cwd: box.checkout });
    const rows = (parseEnvelope(json).data as { rows: Array<Record<string, unknown>> }).rows;
    expect(rows[0]).toMatchObject({ rule: 'default:A+tier:T2', next: 'factory run FE-401' });

    const all = await capture(['status'], { cwd: box.checkout });
    expect(all.stdout).toContain('TICKET');
    expect(all.stdout).toContain('LAST EVENT');
    expect(all.stdout).not.toContain('rule:');
  });
});
