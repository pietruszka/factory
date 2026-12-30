import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import type { Config } from '../config/schema.js';
import type { EventLog } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import type { UiPorts } from '../ports/ui-browser.js';
import { startDevServer } from './dev-server.js';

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

/**
 * Starts `ui.dev_server` and writes one screenshot at `size`. The server is stopped before this returns or throws.
 */
export async function captureUi(options: CaptureUiOptions): Promise<void> {
  const { ui, size, path, ports } = options;
  const server = await startDevServer(options);
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    await ports.browser.screenshot({ url: ui.url, ...size, path });
  } finally {
    await server.stop();
  }
}
