// The child process of the crash tests. It runs the `factory resume` command with a scripted fake worker, under the
// HOME and FACTORY_HOME the test gives it. It starts no model CLI. Started through `node --import tsx`.
// Prints the command's data as one JSON line.
import { join } from 'node:path';

import { openEventLog } from '../../src/event-log/open.js';
import { createPosixProcessTable } from '../../src/ports/process-table.js';
import { createPosixSpawner } from '../../src/ports/spawner.js';
import { createFakeDeps } from './fake-deps.js';
import { createFakeWorkerRuntime, loadScenario } from './fake-worker.js';
import { fakeResumeCommand } from './resume-command.js';

const { scenario, checkout } = JSON.parse(process.argv[2] ?? '{}') as { scenario: string; checkout: string };

// Fixed clock at the time the test run was created, but real sleeping, because a stop waits on `deps.sleep`.
const deps = {
  ...createFakeDeps({ start: Date.parse('2026-01-01T10:00:00.000Z') }),
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
};
const processTable = createPosixProcessTable();
const spawner = createPosixSpawner({ processTable, deps });
const log = openEventLog({ env: process.env, deps });
const playing = (name: string) =>
  createFakeWorkerRuntime({
    scenario: loadScenario(join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios', `${name}.json`)),
    spawner,
    processTable,
    deps,
    eventLog: log,
  });

try {
  const command = fakeResumeCommand({ deps, spawner, processTable, worker: playing(scenario), reviewer: playing('review-approve') });
  const outcome = await command.run({ positionals: ['FE-123'], values: {}, cwd: checkout, packageVersion: '1.2.3', commands: {} });
  process.stdout.write(`${JSON.stringify(outcome.data)}\n`);
} finally {
  log.close();
}
