import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createResumeCommand } from '../../src/cli/resume.js';
import { createRunCommand } from '../../src/cli/run.js';
import { createStatusCommand } from '../../src/cli/status.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLog, openEventLogReadOnly } from '../../src/event-log/open.js';
import { createFakeProcessTable, createPosixProcessTable } from '../../src/ports/process-table.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createPosixSpawner } from '../../src/ports/spawner.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { runFolderPath } from '../../src/run-folder/path.js';
import type { StepRequest } from '../../src/worker-runtime/types.js';
import { resolveFactoryPaths } from '../../src/platform/paths.js';
import { parseEnvelope, runCapture } from '../support/cli-harness.js';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, loadScenario, type WorkerScenario } from '../support/fake-worker.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { waitFor } from '../support/worker-runtime.js';
import { scopeConfig } from '../support/write-scope.js';

const SCENARIOS = join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios');
const MINUTE_MS = 60_000;
const COST = { rateTable: {}, minutes: 30, expectedUsage: [] as const };
/** Hang without `ready.txt`: the planner may write only `plan.md`. */
const PLANNER_HANG: WorkerScenario = { hang: true };
const TICKET = {
  key: 'FE-123',
  summary: 'Example summary',
  description: 'Example description `src/todos.ts`.',
  acceptanceCriteria: 'Example criteria',
  status: 'To Do',
};

const createdHomes: string[] = [];
let previousFactoryHome: string | undefined;

afterEach(() => {
  if (previousFactoryHome === undefined) delete process.env.FACTORY_HOME;
  else process.env.FACTORY_HOME = previousFactoryHome;
  previousFactoryHome = undefined;
  for (const home of createdHomes.splice(0)) {
    rmSync(home, { recursive: true, force: true });
  }
});

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function query(sql: string, ...params: Array<string | number | null>): Array<Record<string, unknown>> {
  const reader = openEventLogReadOnly({ env: process.env });
  try {
    return reader.query(sql, ...params);
  } finally {
    reader.close();
  }
}

async function arrangeSampleHome(): Promise<{ factoryHome: string; checkout: string; deps: FakeDeps }> {
  previousFactoryHome ??= process.env.FACTORY_HOME;
  const factoryHome = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-plan-timeout-')));
  createdHomes.push(factoryHome);
  writeFileSync(join(factoryHome, '.factory-dev-home'), 'factory dev home marker\n');
  writeFileSync(join(factoryHome, 'config.yaml'), `version: 1\n\n${renderModelsSectionYaml()}\n`);
  process.env.FACTORY_HOME = factoryHome;
  const unpacked = await runCapture(['dev-init', '--sample', 'todo-v0', '--json'], { cwd: factoryHome });
  expect(unpacked.exitCode, unpacked.stderr).toBe(0);
  return { factoryHome, checkout: join(factoryHome, 'cache', 'sandbox', 'todo-app'), deps: createFakeDeps() };
}

function recordingRuntime(deps: FakeDeps, scenario: string | WorkerScenario, requests: StepRequest[]) {
  return ({
    log,
    spawner,
    processTable,
  }: {
    log: Parameters<typeof createFakeWorkerRuntime>[0]['eventLog'];
    spawner: Parameters<typeof createFakeWorkerRuntime>[0]['spawner'];
    processTable: Parameters<typeof createFakeWorkerRuntime>[0]['processTable'];
  }) => {
    const fake = createFakeWorkerRuntime({
      scenario: typeof scenario === 'string' ? loadScenario(join(SCENARIOS, `${scenario}.json`)) : scenario,
      spawner,
      processTable,
      deps,
      eventLog: log,
    });
    return {
      ...fake,
      start: (request: StepRequest) => {
        requests.push(request);
        return fake.start(request);
      },
    };
  };
}

describe('planner timeout uses remaining flow wall-clock', () => {
  test('the planner is not killed at 60s or 15 min while minutes remain, and resume retries the plan', async () => {
    const { factoryHome, checkout, deps } = await arrangeSampleHome();
    const requests: StepRequest[] = [];
    const tempDir = join(factoryHome, 'scratch');
    mkdirSync(tempDir, { recursive: true });
    const pending = runCapture(['run', 'FE-123', '--json'], {
      cwd: checkout,
      commands: {
        run: createRunCommand({
          codeHost: createRecordingCodeHost({}),
          deps,
          source: createRecordingTicketSource({ tickets: { 'FE-123': TICKET } }),
          runtime: recordingRuntime(deps, PLANNER_HANG, requests),
          model: 'test-model',
          probe: probe(),
          loadCatalog: catalogSpy().loadCatalog,
          writeScope: { config: scopeConfig(), tempDir },
          cost: COST,
        }),
      },
    });
    pending.catch(() => undefined);
    await waitFor(() => existsSync(resolveFactoryPaths(process.env).dbPath));
    await waitFor(() => query('SELECT id FROM processes').length > 0);

    expect(requests[0]?.stepId).toBe('plan');
    expect(requests[0]?.timeoutMs).toBe(30 * MINUTE_MS);
    expect(requests[0]?.timeoutMs).not.toBe(15 * MINUTE_MS);

    deps.advance(60_000);
    await settle();
    expect(query('SELECT status FROM runs')[0]?.status).toBe('planning');

    deps.advance(15 * MINUTE_MS);
    await settle();
    expect(query('SELECT status FROM runs')[0]?.status).toBe('planning');

    deps.advance(15 * MINUTE_MS);
    const timedOut = await pending;
    expect(timedOut.exitCode, timedOut.stderr).toBe(1);
    expect(query('SELECT status FROM runs')[0]?.status).toBe('timeout');
    const runId = String(query('SELECT run_id FROM runs')[0]?.run_id);
    expect(runId).toBe('run_0001');
    const planPath = join(runFolderPath(process.env, 'todo-app', 'FE-123'), 'runs', runId, 'plan.md');
    expect(existsSync(planPath)).toBe(false);

    const status = await runCapture(['status', 'FE-123'], {
      cwd: checkout,
      commands: { status: createStatusCommand({ deps, processTable: createFakeProcessTable() }) },
    });
    expect(status.exitCode, status.stderr).toBe(0);
    expect(status.stdout).not.toContain('factory approve');
    expect(status.stdout).toContain('factory resume FE-123 --minutes +15');
    expect(status.stdout).toContain('Dollars do not extend minutes');

    const blocked = await runCapture(['run', 'FE-123', '--json'], {
      cwd: checkout,
      commands: {
        run: createRunCommand({
          codeHost: createRecordingCodeHost({}),
          deps,
          source: createRecordingTicketSource({ tickets: { 'FE-123': TICKET } }),
          runtime: recordingRuntime(deps, 'plan-only', []),
          model: 'test-model',
          probe: probe(),
          loadCatalog: catalogSpy().loadCatalog,
          writeScope: { config: scopeConfig(), tempDir },
          cost: COST,
        }),
      },
    });
    expect(blocked.exitCode, blocked.stderr).toBe(2);
    expect(parseEnvelope(blocked).errors[0]?.code).toBe('run_active');
    expect(parseEnvelope(blocked).next_command).toBe('factory resume FE-123 --minutes +15');

    const retryRequests: StepRequest[] = [];
    const log = openEventLog({ env: process.env, deps, factoryVersion: '0.0.0-test' });
    try {
      const processTable = createPosixProcessTable();
      const fake = createFakeWorkerRuntime({
        scenario: loadScenario(join(SCENARIOS, 'plan-only.json')),
        spawner: createPosixSpawner({ processTable, deps }),
        processTable,
        deps,
        eventLog: log,
      });
      const runtime = {
        ...fake,
        start: (request: StepRequest) => {
          retryRequests.push(request);
          return fake.start(request);
        },
      };
      const resumed = await runCapture(['resume', 'FE-123', '--minutes', '+15', '--json'], {
        cwd: checkout,
        commands: { resume: createResumeCommand({ deps, runtime, cost: COST }) },
      });
      expect(resumed.exitCode, resumed.stderr).toBe(0);
      expect(parseEnvelope(resumed).next_command).toBe('factory approve FE-123');
      expect(query('SELECT status FROM runs')[0]?.status).toBe('awaiting_approval');
      expect(retryRequests.map((request) => request.stepId)).toEqual(['plan']);
      expect(readFileSync(planPath, 'utf8')).toContain('# Plan');
    } finally {
      log.close();
    }
  });
});
