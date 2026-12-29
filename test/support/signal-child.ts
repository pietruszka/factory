// The child process of test/cli/stop-signals.test.ts: a stand-in for a factory command with one worker and one gate
// running. Started through `node --import tsx`. Prints both pids as one JSON line, then waits for a signal.
import { killChildrenOnSignal } from '../../src/cli/stop-signals.js';
import { createSystemDeps } from '../../src/platform/deps.js';
import { createPosixProcessTable } from '../../src/ports/process-table.js';
import { createGateCommandRunner } from '../../src/ports/shell-command.js';
import { createPosixSpawner } from '../../src/ports/spawner.js';

killChildrenOnSignal();
const deps = createSystemDeps();
const cwd = process.cwd();
const worker = await createPosixSpawner({ processTable: createPosixProcessTable(), deps }).spawn({ command: 'sleep', args: ['60'], cwd });
void createGateCommandRunner(deps)('sleep 60; true', {
  cwd,
  timeoutMs: 60_000,
  onStart: ({ pid }) => process.stdout.write(`${JSON.stringify([worker.pid, pid])}\n`),
});
