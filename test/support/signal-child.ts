// The child process of test/cli/stop-signals.test.ts: a stand-in for a factory command with one worker, one gate and one
// background process running. Started through `node --import tsx`. Prints their pids as one JSON line, then waits for a
// signal. With the argument `background` it starts only that process, prints its pid and ends.
import { killChildrenOnSignal } from '../../src/cli/stop-signals.js';
import { createSystemDeps } from '../../src/platform/deps.js';
import { createPosixProcessTable } from '../../src/ports/process-table.js';
import { createGateCommandRunner } from '../../src/ports/shell-command.js';
import { createPosixSpawner } from '../../src/ports/spawner.js';

killChildrenOnSignal();
const deps = createSystemDeps();
const cwd = process.cwd();
const spawner = createPosixSpawner({ processTable: createPosixProcessTable(), deps });
const background = await spawner.spawn({ command: 'sleep', args: ['60'], cwd, background: true });
if (process.argv[2] === 'background') {
  process.stdout.write(`${JSON.stringify([background.pid])}\n`);
} else {
  const worker = await spawner.spawn({ command: 'sleep', args: ['60'], cwd });
  void createGateCommandRunner(deps)('sleep 60; true', {
    cwd,
    timeoutMs: 60_000,
    onStart: ({ pid }) => process.stdout.write(`${JSON.stringify([worker.pid, pid, background.pid])}\n`),
  });
}
