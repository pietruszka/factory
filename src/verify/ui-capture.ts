import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import type { Config } from '../config/schema.js';
import type { EventLog } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError } from '../platform/errors.js';
import type { UiPorts } from '../ports/ui-browser.js';

/** How long the dev server has to answer on `ui.url`. */
const READY_MS = 60_000;
const POLL_MS = 200;

interface CaptureUiOptions {
  deps: Deps;
  log: EventLog;
  runId: string;
  /** Names the process row of the dev server. */
  stepId: string;
  ui: NonNullable<Config['ui']>;
  /** The folder `ui.dev_server` runs in. */
  cwd: string;
  /** The viewport: the pixel size of the mockup. */
  size: { width: number; height: number };
  /** The PNG to write. */
  path: string;
  ports: UiPorts;
}

const failed = (message: string): FactoryError =>
  new FactoryError({ code: 'ui_capture_failed', message, where: 'ui', next: 'Fix the ui config or the dev server', exitCode: 1 });

/**
 * Starts `ui.dev_server` with `PORT` set to `ui.port`, waits for `ui.url` and writes one screenshot at `size`.
 * A taken port is refused: no other port is tried. The server is stopped before this returns or throws, and it
 * has a process row while it runs, so `factory kill` stops it too.
 */
export async function captureUi(options: CaptureUiOptions): Promise<void> {
  const { deps, log, runId, stepId, ui, cwd, size, path, ports } = options;
  const { spawner, browser } = ports;
  if (await browser.portTaken(ui.port)) {
    throw failed(`Port ${ui.port} (ui.port) is already taken, so the dev server was not started.`);
  }
  // The `exit` line keeps the shell alive. Without it the shell replaces itself with a single command, and the
  // recorded command line would no longer match the process that has to be killed.
  const args = ['-c', `${ui.dev_server}\nexit $?`];
  const command = ['sh', ...args].join(' ');
  const child = await spawner.spawn({ command: 'sh', args, cwd, env: { PORT: String(ui.port), PWD: cwd } });
  let exitCode: number | null | undefined;
  void child.exit.then((exit) => {
    exitCode = exit.code;
  });
  let row: { id: number } | undefined;
  try {
    row = log.appendProcess({ run_id: runId, step: stepId, pid: child.pid, command });
    const deadline = deps.now() + READY_MS;
    for (;;) {
      if (exitCode !== undefined) throw failed(`ui.dev_server exited with ${exitCode ?? 'a signal'} before ${ui.url} answered.`);
      if (await browser.answers(ui.url)) break;
      if (deps.now() >= deadline) throw failed(`${ui.url} did not answer within ${READY_MS / 1000} seconds on port ${ui.port}.`);
      await deps.sleep(POLL_MS);
    }
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    await browser.screenshot({ url: ui.url, ...size, path });
  } finally {
    // The polite stop remembers the process group, so the kill also reaps what the shell left behind.
    await spawner.termTree(child.pid, command);
    await spawner.killTree(child.pid, command);
    if (row !== undefined) log.endProcess(row.id);
  }
}
