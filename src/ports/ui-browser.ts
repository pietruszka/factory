import { chmodSync, existsSync } from 'node:fs';
import { connect } from 'node:net';

import type { Deps } from '../platform/deps.js';
import { FactoryError } from '../platform/errors.js';
import { createPlaywrightBrowserDriver, type BrowserDriver } from './browser-session.js';
import { createPosixProcessTable } from './process-table.js';
import { createPosixSpawner, type Spawner } from './spawner.js';

interface Screenshot {
  url: string;
  width: number;
  height: number;
  /** The PNG to write. */
  path: string;
}

/** What the mockup verifier needs from the network and the browser. */
export interface UiBrowser {
  /** True when something already listens on `port` of this machine. */
  portTaken(port: number): Promise<boolean>;
  /** True when `url` answers with any HTTP response. */
  answers(url: string): Promise<boolean>;
  /** Writes a PNG of exactly `width` by `height` of the page at `url`, mode 0600. */
  screenshot(shot: Screenshot): Promise<void>;
}

interface VisionInput {
  mockup: Buffer;
  screenshot: Buffer;
  regions: ReadonlyArray<{ region: string; x: number; y: number; width: number; height: number }>;
}

/** Looks at both images and gives one verdict per region. It must not be the builder's model. */
export type VisionJudge = (input: VisionInput) => Promise<ReadonlyArray<{ region: string; ok: boolean; note: string }>>;

/** The outside world of the UI: the dev server process, the browsers and the vision judge. */
export interface UiPorts {
  spawner: Spawner;
  browser: UiBrowser;
  /** Production has none until an image path for the `visionJudge` model is confirmed (D-6). */
  judge?: VisionJudge;
  /** The Chrome of a browser session. Without it preflight does not look for ffmpeg. */
  pages?: BrowserDriver;
}

interface FakeUiBrowser extends UiBrowser {
  readonly screenshots: readonly Screenshot[];
}

/** An in-memory UiBrowser. The "screenshot" is the text `fake-png`. */
export function createFakeUiBrowser(
  options: { takenPorts?: readonly number[]; answers?: boolean; failure?: FactoryError; write?: (path: string) => void } = {},
): FakeUiBrowser {
  const screenshots: Screenshot[] = [];
  return {
    screenshots,
    portTaken: (port) => Promise.resolve(options.takenPorts?.includes(port) ?? false),
    answers: () => Promise.resolve(options.answers ?? true),
    screenshot: (shot) => {
      if (options.failure !== undefined) return Promise.reject(options.failure);
      screenshots.push(shot);
      options.write?.(shot.path);
      return Promise.resolve();
    },
  };
}

const CHROME_CANDIDATES = [
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/opt/google/chrome/chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

const failed = (message: string, next: string): FactoryError =>
  new FactoryError({ code: 'ui_capture_failed', message, where: 'ui', next, exitCode: 1 });

const listening = (host: string, port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (taken: boolean): void => {
      socket.destroy();
      resolve(taken);
    };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });

function findChrome(env: NodeJS.ProcessEnv): string {
  const executablePath = [env.CHROME_PATH, env.CHROME_BIN, ...CHROME_CANDIDATES].find(
    (candidate) => candidate !== undefined && existsSync(candidate),
  );
  if (executablePath === undefined) throw failed('No installed Chrome was found.', 'Install Chrome or set CHROME_PATH to its executable');
  return executablePath;
}

/** `playwright-core` with the installed Chrome. Nothing is downloaded. */
function createPlaywrightUiBrowser(env: NodeJS.ProcessEnv): UiBrowser {
  return {
    // A dev server may listen on either loopback address only.
    portTaken: async (port) => (await listening('127.0.0.1', port)) || (await listening('::1', port)),
    answers: async (url) => {
      try {
        const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
        await response.body?.cancel();
        return true;
      } catch {
        return false;
      }
    },
    screenshot: async ({ url, width, height, path }) => {
      const executablePath = findChrome(env);
      // Loaded here so that no other command pays for it.
      const { chromium } = await import('playwright-core');
      try {
        const browser = await chromium.launch({ executablePath });
        try {
          const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
          await page.goto(url, { waitUntil: 'load' });
          // An app that polls never goes idle, so this wait is allowed to run out.
          await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);
          await page.screenshot({ path, animations: 'disabled' });
        } finally {
          await browser.close();
        }
      } catch (error) {
        const reason = error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error);
        throw failed(`The screenshot of ${url} failed: ${reason}`, 'Check that the UI loads in Chrome');
      }
      chmodSync(path, 0o600);
    },
  };
}

export function createUiPorts(env: NodeJS.ProcessEnv, deps: Deps): UiPorts {
  return {
    spawner: createPosixSpawner({ processTable: createPosixProcessTable(), deps }),
    browser: createPlaywrightUiBrowser(env),
    pages: createPlaywrightBrowserDriver({ executable: () => findChrome(env), deps }),
  };
}
