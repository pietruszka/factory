import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { runCli, type RunCliOptions } from '../../src/cli/main.js';
import { createPlanCommand } from '../../src/cli/plan.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLogReadOnly } from '../../src/event-log/open.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { parseEnvelope, type CliRun } from '../support/cli-harness.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, type WorkerScenario } from '../support/fake-worker.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { scopeConfig } from '../support/write-scope.js';

const REFUSAL = 'Rejected: No one can approve this action in a non-interactive session, so it was not run. Do not retry it.';
const REASON = 'No one can approve this action in a non-interactive session, so it was not run.';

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

async function capture(argv: string[], overrides: Partial<Omit<RunCliOptions, 'argv' | 'stdout' | 'stderr'>> = {}): Promise<CliRun> {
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

function query(env: NodeJS.ProcessEnv, sql: string): Array<Record<string, unknown>> {
  const reader = openEventLogReadOnly({ env });
  try {
    return reader.query(sql);
  } finally {
    reader.close();
  }
}

/** Marked throwaway FACTORY_HOME with the unpacked sample. Never the real factory home. */
async function arrangeSampleHome(): Promise<{ factoryHome: string; checkout: string }> {
  previousFactoryHome ??= process.env.FACTORY_HOME;
  const factoryHome = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-plan-l3-')));
  createdHomes.push(factoryHome);
  writeFileSync(join(factoryHome, '.factory-dev-home'), 'factory dev home marker\n');
  writeFileSync(join(factoryHome, 'config.yaml'), `version: 1\n\n${renderModelsSectionYaml()}\n`);
  process.env.FACTORY_HOME = factoryHome;
  const unpacked = await capture(['dev-init', '--sample', 'todo-v0', '--json'], { cwd: factoryHome });
  expect(unpacked.exitCode, unpacked.stderr).toBe(0);
  return { factoryHome, checkout: join(factoryHome, 'cache', 'sandbox', 'todo-app') };
}

describe('a refused plan step', () => {
  test('ends needs_human, records one step_refusal, and the command message contains The agent refused', async () => {
    const { factoryHome, checkout } = await arrangeSampleHome();
    const tempDir = join(factoryHome, 'scratch');
    mkdirSync(tempDir, { recursive: true });
    const scenario = { text: REFUSAL, exitCode: 1 } as WorkerScenario;
    const source = createRecordingTicketSource({
      tickets: {
        'FE-123': {
          key: 'FE-123',
          summary: 'Example summary',
          description: 'Example description `src/todos.ts`.',
          acceptanceCriteria: 'Example criteria',
          status: 'To Do',
        },
      },
    });

    const planned = await capture(['plan', 'FE-123', '--json'], {
      cwd: checkout,
      commands: {
        plan: createPlanCommand({
          deps: createFakeDeps(),
          source,
          runtime: ({ deps, log, spawner, processTable }) =>
            createFakeWorkerRuntime({ scenario, spawner, processTable, deps, eventLog: log }),
          model: 'test-model',
          probe: probe(),
          loadCatalog: catalogSpy().loadCatalog,
          writeScope: { config: scopeConfig(), tempDir },
        }),
      },
    });

    expect(query(process.env, 'SELECT status FROM runs')).toEqual([{ status: 'needs_human' }]);
    const refusals = query(process.env, "SELECT payload_json FROM events WHERE type = 'step_refusal'");
    expect(refusals).toHaveLength(1);
    expect(JSON.parse(String(refusals[0]?.payload_json)).reason).toBe(REASON);
    expect(parseEnvelope(planned).errors[0]?.message).toContain('The agent refused');
  });
});
