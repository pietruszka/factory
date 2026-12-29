import type { Config } from '../config/schema.js';
import type { EventLog } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError } from '../platform/errors.js';
import type { UiPorts } from '../ports/ui-browser.js';

/** How long the dev server has to answer on `ui.url`. */
const READY_MS = 60_000;
const POLL_MS = 200;

interface DevServerOptions {
  deps: Deps;
  log: EventLog;
  runId: string;
  /** Names the process row of the dev server. */
  stepId: string;
  ui: NonNullable<Config['ui']>;
  /** The folder `ui.dev_server` runs in. */
  cwd: string;
  ports: UiPorts;
  /** Leaves the server running when this command exits. */
  background?: boolean;
}

const failed = (message: string): FactoryError =>
  new FactoryError({ code: 'ui_capture_failed', message, where: 'ui', next: 'Fix the ui config or the dev server', exitCode: 1 });

/**
 * Starts `ui.dev_server` with `PORT` set to `ui.port` and waits for `ui.url`. A taken port is refused: no other port
 * is tried. The server has a process row while it runs, so `factory kill` stops it. The caller must call `stop`;
 * when this throws, the server is already stopped.
 */
export async function startDevServer(options: DevServerOptions): Promise<{ stop(): Promise<void> }> {
  const { deps, log, runId, stepId, ui, cwd, ports, background } = options;
  const { spawner, browser } = ports;
  if (await browser.portTaken(ui.port)) {
    throw failed(`Port ${ui.port} (ui.port) is already taken, so the dev server was not started.`);
  }
  const args = ['-c', ui.dev_server];
  const command = ['sh', ...args].join(' ');
  const child = await spawner.spawn({ command: 'sh', args, cwd, env: { PORT: String(ui.port), PWD: cwd }, background });
  let exitCode: number | null | undefined;
  void child.exit.then((exit) => {
    exitCode = exit.code;
  });
  let row: { id: number } | undefined;
  const stop = async (): Promise<void> => {
    // The polite stop remembers the process group, so the kill also reaps what the shell left behind.
    await spawner.termTree(child.pid, child.startTime);
    await spawner.killTree(child.pid, child.startTime);
    if (row !== undefined) log.endProcess(row.id);
  };
  try {
    row = log.appendProcess({ run_id: runId, step: stepId, pid: child.pid, command, start_time: child.startTime });
    const deadline = deps.now() + READY_MS;
    for (;;) {
      if (exitCode !== undefined) throw failed(`ui.dev_server exited with ${exitCode ?? 'a signal'} before ${ui.url} answered.`);
      if (await browser.answers(ui.url)) break;
      if (deps.now() >= deadline) throw failed(`${ui.url} did not answer within ${READY_MS / 1000} seconds on port ${ui.port}.`);
      await deps.sleep(POLL_MS);
    }
  } catch (error) {
    await stop();
    throw error;
  }
  return { stop };
}
