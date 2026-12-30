import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { CONNECT_MS, launchChrome, shown, within, type ChromeOptions } from './browser-session.js';
import { chromeFolder, removeChromeProfile } from './chrome-profiles.js';
import { sessionFor, type SavedSession } from './saved-session.js';

const windowProfile = (env: NodeJS.ProcessEnv, runId: string): string => join(chromeFolder(env, runId), 'login');

/**
 * Opens a visible Chrome that outlives this command, for a person to log in. Nothing records it or limits where it
 * goes, and nobody is attached. `stopRunProcesses` stops it and removes its profile. It opens the origin and path of
 * `url` only: the rest would show in `ps` and can carry a code. Gives what stops it. Throws `ui_browser_failed` when it
 * does not start.
 */
export async function openLoginWindow(options: ChromeOptions & { url: string }): Promise<() => Promise<void>> {
  const { env, driver, runId, url } = options;
  const userDataDir = windowProfile(env, runId);
  // The port file of an earlier window would pass for this one.
  removeChromeProfile(userDataDir);
  mkdirSync(userDataDir, { recursive: true, mode: 0o700 });
  const { cleanUp } = await launchChrome({ ...options, userDataDir, args: [shown(url)], background: true }, (exited) => driver.ready(userDataDir, exited));
  return cleanUp;
}

/** The login in the open window of the run, for the app at `url`. Undefined when the window is gone or does not answer. */
export async function readLoginWindow(options: Pick<ChromeOptions, 'env' | 'deps' | 'driver' | 'runId'> & { url: string }): Promise<SavedSession | undefined> {
  const { env, deps, driver, runId, url } = options;
  try {
    return sessionFor(url, await within(deps, CONNECT_MS, driver.readSession(windowProfile(env, runId), new URL(url).origin)));
  } catch {
    return undefined;
  }
}
