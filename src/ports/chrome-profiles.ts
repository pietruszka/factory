import { rmSync } from 'node:fs';
import { join } from 'node:path';

import { resolveFactoryPaths } from '../platform/paths.js';
import { assertSlug } from '../run-folder/path.js';

/** `<cacheRoot>/chrome/<runId>`: every Chrome profile of the run. A profile holds cookies, so it goes when its Chrome does. */
export function chromeFolder(env: NodeJS.ProcessEnv, runId: string): string {
  assertSlug('run', runId);
  return join(resolveFactoryPaths(env).cacheRoot, 'chrome', runId);
}

/** Retries, because a Chrome that was just killed can still be writing. Links in it are removed, not followed. */
export function removeChromeProfile(path: string): void {
  rmSync(path, { recursive: true, force: true, maxRetries: 3 });
}
