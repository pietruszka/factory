import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { expect } from 'vitest';

import { createPlanCommand } from '../../src/cli/plan.js';
import { createStatusCommand } from '../../src/cli/status.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLogReadOnly } from '../../src/event-log/open.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { runFolderPath } from '../../src/run-folder/path.js';
import { runCapture, type CliRun } from './cli-harness.js';
import { createFakeDeps } from './fake-deps.js';
import { createFakeWorkerRuntime, loadScenario } from './fake-worker.js';
import { catalogSpy, probe } from './preflight.js';
import { scopeConfig } from './write-scope.js';
import { snapshotRepo, type RepoSnapshot } from './work-repo.js';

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
let originalFactoryHome: string | undefined;
let hasOriginal = false;

/** Restores `FACTORY_HOME` and removes every home this file made. Call from afterEach. */
export function cleanupSkillFlow(): void {
  if (hasOriginal) {
    if (originalFactoryHome === undefined) delete process.env.FACTORY_HOME;
    else process.env.FACTORY_HOME = originalFactoryHome;
    hasOriginal = false;
  }
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
}

/** A marked throwaway `FACTORY_HOME` with the unpacked sample. Never the real factory home. */
async function arrangeSampleHome(): Promise<{ factoryHome: string; checkout: string }> {
  if (!hasOriginal) {
    originalFactoryHome = process.env.FACTORY_HOME;
    hasOriginal = true;
  }
  const factoryHome = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-skill-l3-')));
  homes.push(factoryHome);
  writeFileSync(join(factoryHome, '.factory-dev-home'), 'factory dev home marker\n');
  // Preflight requires the model roles; `version: 1` alone is not enough.
  writeFileSync(join(factoryHome, 'config.yaml'), `version: 1\n\n${renderModelsSectionYaml()}\n`);
  process.env.FACTORY_HOME = factoryHome;
  const unpacked = await runCapture(['dev-init', '--sample', 'todo-v0', '--json'], { cwd: factoryHome });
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
export async function driveTicket(path: TicketPath): Promise<DrivenTicket> {
  const { factoryHome, checkout } = await arrangeSampleHome();
  const tempDir = join(factoryHome, 'scratch');
  mkdirSync(tempDir, { recursive: true });
  const commands = {
    plan: createPlanCommand({
      deps: createFakeDeps(),
      source: createRecordingTicketSource({ tickets: { 'FE-123': TICKET } }),
      runtime: ({ deps, log, spawner, processTable }) =>
        createFakeWorkerRuntime({
          scenario: loadScenario(join(SCENARIOS, 'plan-only.json')),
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
