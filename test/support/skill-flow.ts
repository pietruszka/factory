import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { expect } from 'vitest';

import { createPlanCommand } from '../../src/cli/plan.js';
import { createReviewCommand } from '../../src/cli/review.js';
import { createStatusCommand } from '../../src/cli/status.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLogReadOnly } from '../../src/event-log/open.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createFakePlatform } from '../../src/ports/platform.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { runFolderPath } from '../../src/run-folder/path.js';
import type { WorkerRuntime } from '../../src/worker-runtime/types.js';
import { runCapture, type CliRun } from './cli-harness.js';
import { createFakeDeps } from './fake-deps.js';
import { createFakeWorkerRuntime, loadScenario } from './fake-worker.js';
import { catalogSpy, probe } from './preflight.js';
import { scopeConfig } from './write-scope.js';
import { git, snapshotRepo, type RepoSnapshot } from './work-repo.js';

const SCENARIOS = join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios');
// The description names a T1 path so the router accepts the ticket.
const TICKET = {
  key: 'FE-123',
  summary: 'Example summary',
  description: 'Example description `src/todos.ts`.',
  acceptanceCriteria: 'Example criteria',
  status: 'To Do',
};
const DROPPED_COLUMNS = new Set(['id', 'run_id', 'started_at', 'ended_at']);

/** `A`: a small story. `E`: the same ticket labelled as a bug. `H`: a T0 chore that bumps a dev dependency. */
type TicketFlow = 'A' | 'E' | 'H';

const SCENARIO: Record<TicketFlow, string> = { A: 'plan-only.json', E: 'plan-only-bug.json', H: 'plan-only.json' };
const CHORE_DESCRIPTION = 'Bump the dev dependency `eslint` from `9.39.5` to `9.39.6` in `package.json`.';

const ticketFor = (flow: TicketFlow) =>
  flow === 'E' ? { ...TICKET, labels: ['bug'] } : flow === 'H' ? { ...TICKET, labels: ['chore'], description: CHORE_DESCRIPTION } : TICKET;

/** `cli`: plain commands, text output. `client`: what an agent client sends: `--json` and `approve --client opencode`. */
type TicketPath = 'cli' | 'client';

interface RunRecord {
  runs: unknown[];
  types: string[];
  route: unknown[];
  checks: unknown[];
  schema: unknown[];
  planMd: string;
}

interface DrivenTicket {
  plan: CliRun;
  approve: CliRun;
  status: CliRun;
  /** The `client` column of every approvals row. */
  clients: string[];
  /** The work repo (tree, index, refs) just before the commands and just after them. */
  before: RepoSnapshot;
  after: RepoSnapshot;
  record: RunRecord;
}

const homes: string[] = [];
let original: { FACTORY_HOME: string | undefined; HOME: string | undefined } | undefined;

/** Restores `FACTORY_HOME` and `HOME` and removes every home this file made. Call from afterEach. */
export function cleanupSkillFlow(): void {
  if (original !== undefined) {
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    original = undefined;
  }
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
}

/** A marked throwaway `FACTORY_HOME` with the unpacked sample. Never the real factory home. */
async function arrangeSampleHome(tag = 'todo-v0'): Promise<{ factoryHome: string; checkout: string }> {
  original ??= { FACTORY_HOME: process.env.FACTORY_HOME, HOME: process.env.HOME };
  // The home sits one level down, so the private sibling that `dev-init` writes is removed with the root.
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-skill-l3-')));
  homes.push(root);
  const factoryHome = join(root, 'home');
  mkdirSync(factoryHome);
  writeFileSync(join(factoryHome, '.factory-dev-home'), 'factory dev home marker\n');
  // Preflight requires the model roles; `version: 1` alone is not enough.
  writeFileSync(join(factoryHome, 'config.yaml'), `version: 1\n\n${renderModelsSectionYaml()}\n`);
  process.env.FACTORY_HOME = factoryHome;
  process.env.HOME = root;
  const unpacked = await runCapture(['dev-init', '--sample', tag, '--json'], { cwd: factoryHome });
  expect(unpacked.exitCode, unpacked.stderr).toBe(0);
  return { factoryHome, checkout: join(factoryHome, 'cache', 'sandbox', 'todo-app') };
}

/** Reads the current `FACTORY_HOME` log and reduces it to what must be equal between two paths. */
function recordOf(factoryHome: string, repo: string): RunRecord {
  const reader = openEventLogReadOnly({ env: process.env });
  try {
    const scrub = (value: Record<string, unknown>): unknown => JSON.parse(JSON.stringify(value).replaceAll(factoryHome, '<HOME>'));
    const clean = (row: Record<string, unknown>): unknown =>
      scrub(Object.fromEntries(Object.entries(row).filter(([column]) => !DROPPED_COLUMNS.has(column))));
    return {
      runs: reader.query('SELECT * FROM runs ORDER BY rowid').map(clean),
      types: reader.query('SELECT type FROM events ORDER BY id').map((row) => String(row.type)),
      route: reader
        .query("SELECT payload_json FROM events WHERE type = 'route' ORDER BY id")
        .map((row) => scrub(JSON.parse(String(row.payload_json)))),
      checks: reader.query('SELECT gate, item, ok, note FROM check_rows ORDER BY id').map(clean),
      schema: reader.query('SELECT name, sql FROM sqlite_master ORDER BY name').map(clean),
      planMd: readFileSync(
        join(
          runFolderPath(process.env, repo, 'FE-123'),
          'runs',
          String(reader.query('SELECT run_id FROM runs ORDER BY rowid DESC LIMIT 1')[0]?.run_id),
          'plan.md',
        ),
        'utf8',
      ),
    };
  } finally {
    reader.close();
  }
}

/**
 * `plan`, `approve` and `status` for FE-123 in a fresh sample home, with the fake planner and the recording
 * ticket source. Reads the current `FACTORY_HOME`, so call `cleanupSkillFlow` from afterEach.
 */
export async function driveTicket(path: TicketPath, flow: TicketFlow = 'A'): Promise<DrivenTicket> {
  const { factoryHome, checkout } = await arrangeSampleHome();
  const tempDir = join(factoryHome, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  const commands = {
    plan: createPlanCommand({
      deps: createFakeDeps(),
      source: createRecordingTicketSource({ tickets: { 'FE-123': ticketFor(flow) } }),
      runtime: ({ deps, log, spawner, processTable }) =>
        createFakeWorkerRuntime({
          scenario: loadScenario(join(SCENARIOS, SCENARIO[flow])),
          spawner,
          processTable,
          deps,
          eventLog: log,
        }),
      model: 'test-model',
      probe: probe(),
      loadCatalog: catalogSpy().loadCatalog,
      writeScope: { config: scopeConfig(), tempDir },
    }),
    status: createStatusCommand({ deps: createFakeDeps(), processTable: createFakeProcessTable() }),
  };
  const before = snapshotRepo(checkout);
  const json = path === 'client' ? ['--json'] : [];
  const client = path === 'client' ? ['--client', 'opencode'] : [];
  const plan = await runCapture(['plan', 'FE-123', ...json], { cwd: checkout, commands });
  const approve = await runCapture(['approve', 'FE-123', ...client, ...json], { cwd: checkout, commands });
  const status = await runCapture(['status', 'FE-123', ...json], { cwd: checkout, commands });
  const repo = basename(checkout);
  const record = recordOf(factoryHome, repo);
  const reader = openEventLogReadOnly({ env: process.env });
  try {
    const clients = reader.query('SELECT client FROM approvals ORDER BY id').map((row) => String(row.client));
    return { plan, approve, status, clients, before, after: snapshotRepo(checkout), record };
  } finally {
    reader.close();
  }
}

const PULL_URL = 'https://github.com/factory-sandbox/todo-app/pull/1';
const REPLY = '{"verdict":"approve","criteria":[{"ac":1,"status":"met","file":"src/App.tsx","line":1}],"findings":[]}';

const reviewer: WorkerRuntime = {
  id: 'fake-worker',
  capabilities: () => ({ resume: false, readOnly: true, structuredOutput: true }),
  detectVersion: async () => '0',
  start: () => ({
    events: (async function* () {})(),
    result: Promise.resolve({ exitReason: 'ok', rawText: REPLY, durationMs: 1, processes: [], costUsd: 0 }),
    kill: async () => {},
  }),
};

interface DrivenReview {
  review: CliRun;
  /** The code host methods that were called. */
  hostCalls: string[];
  record: { runs: unknown[]; types: string[]; route: unknown[]; checks: unknown[]; reviewMd: string };
}

/** `review` of the sample's one pull request in a fresh sample home, with a fake reviewer, host, ticket and gates. */
export async function driveReview(path: TicketPath): Promise<DrivenReview> {
  const { factoryHome, checkout } = await arrangeSampleHome('todo-v1');
  const host = createRecordingCodeHost({
    pullRequests: {
      'factory-sandbox/todo-app#1': {
        number: 1,
        title: 'TODO-2 Clear completed todos',
        url: PULL_URL,
        headBranch: 'review/todo-v1',
        headSha: git(checkout, 'rev-parse', 'refs/heads/review/todo-v1'),
        baseRef: 'main',
        body: '',
      },
    },
  });
  const command = createReviewCommand({
    deps: createFakeDeps(),
    codeHost: host,
    source: createRecordingTicketSource({ tickets: { 'TODO-2': { ...TICKET, key: 'TODO-2', description: '`src/App.tsx`' } } }),
    platform: () => createFakePlatform(),
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    installRun: () => Promise.resolve({ exitCode: 0 }),
    runtime: () => reviewer,
    gateRun: () => Promise.resolve({ exitCode: 0, output: '', timedOut: false }),
    cost: { rateTable: {}, minutes: 30, expectedUsage: [] },
  });
  const review = await runCapture(['review', PULL_URL, ...(path === 'client' ? ['--json'] : [])], {
    cwd: checkout,
    commands: { review: command },
  });
  const reader = openEventLogReadOnly({ env: process.env });
  try {
    const runId = String(reader.query('SELECT run_id FROM runs')[0]?.run_id);
    const scrub = (value: unknown): unknown =>
      JSON.parse(JSON.stringify(value).replaceAll(factoryHome, '<HOME>').replaceAll(runId, '<RUN>'));
    const clean = (row: Record<string, unknown>): unknown =>
      scrub(Object.fromEntries(Object.entries(row).filter(([column]) => !DROPPED_COLUMNS.has(column))));
    const folder = openRunFolder(process.env, { repo: basename(checkout), ticket: PULL_URL }).run(runId);
    return {
      review,
      hostCalls: host.calls.map((call) => call.method),
      record: {
        runs: reader.query('SELECT * FROM runs ORDER BY rowid').map(clean),
        types: reader.query('SELECT type FROM events ORDER BY id').map((row) => String(row.type)),
        route: reader
          .query("SELECT payload_json FROM events WHERE type = 'route' ORDER BY id")
          .map((row) => scrub(JSON.parse(String(row.payload_json)))),
        checks: reader.query('SELECT gate, item, ok, note FROM check_rows ORDER BY id').map(clean),
        reviewMd: scrub(readFileSync(join(folder.path, 'review.md'), 'utf8')) as string,
      },
    };
  } finally {
    reader.close();
  }
}
