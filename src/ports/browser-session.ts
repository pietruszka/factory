import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { BrowserContextOptions, Page } from 'playwright-core';

import type { EventLog } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError } from '../platform/errors.js';
import type { Spawner } from './spawner.js';

/** What a session reports instead of a video path when there is none. */
export const NO_VIDEO = 'no video';

/** The one page of a running Chrome. The session puts the origin rule around it. */
interface PageDriver {
  /** The URL of the main frame. */
  url(): string;
  goto(url: string): Promise<void>;
  back(): Promise<void>;
  /** The accessibility tree, with refs such as `[ref=e2]`. */
  snapshot(): Promise<string>;
  click(ref: string): Promise<void>;
  type(ref: string, text: string): Promise<void>;
  /** A URL whose navigation was stopped since the last call. */
  takeBlocked(): string | undefined;
  /** Writes the trace, and the video when it recorded one, then lets go of the page. */
  finish(files: { trace: string; video?: string }): Promise<void>;
}

export interface BrowserDriver {
  /** The Chrome to start. */
  executable(): string;
  /** False when Playwright's ffmpeg is missing. Nothing is downloaded. */
  hasVideo(): boolean;
  /** Attaches to the Chrome that was started on `userDataDir`. */
  connect(options: {
    userDataDir: string;
    /** Where to record. Absent: no video. */
    videoDir?: string;
    /** Whether a page may navigate there. */
    allows: (url: string) => boolean;
    /** Settles when Chrome exits. */
    exited: Promise<unknown>;
  }): Promise<PageDriver>;
}

export interface BrowserSession {
  /** `url` may be relative to the URL the session was opened with. */
  navigate(url: string): Promise<void>;
  snapshot(): Promise<string>;
  click(ref: string): Promise<void>;
  type(ref: string, text: string): Promise<void>;
  /** Writes the files and stops Chrome. Safe when Chrome is already gone. */
  close(): Promise<{ trace: string | undefined; video: string }>;
}

interface OpenBrowserSessionOptions {
  spawner: Spawner;
  driver: BrowserDriver;
  log: EventLog;
  runId: string;
  /** Names the process row of Chrome. */
  stepId: string;
  /** `ui.url`. Its origin is the only one a page may be on. */
  url: string;
  /** The folder for `trace.zip` and `video.webm`. */
  dir: string;
}

const sessionError = (code: string, message: string, next: string): FactoryError =>
  new FactoryError({ code, message, where: 'ui', next, exitCode: 1 });

/** The first line only: the rest of a Playwright message repeats the call, typed text included. */
const reasonOf = (error: Error): string => error.message.split('\n')[0] ?? '';

const asError = <T>(thrown: T): Error => (thrown instanceof Error ? thrown : new Error(String(thrown)));

/** A ref from `snapshot`. Anything else could be read as a selector. */
const REF = /^(f\d+)?e\d+$/;

/**
 * Starts a headless Chrome through the spawner, with a process row so that `factory kill` stops it, and returns a
 * session that stays on the origin of `url`. The Chrome profile is a temp folder that `close` removes.
 */
export async function openBrowserSession(options: OpenBrowserSessionOptions): Promise<BrowserSession> {
  const { spawner, driver, log, runId, stepId, url, dir } = options;
  const origin = new URL(url).origin;
  const allows = (target: string): boolean =>
    target === 'about:blank' || (URL.canParse(target) && new URL(target).origin === origin);
  const refused = (target: string): FactoryError =>
    sessionError('ui_navigation_refused', `Navigation to ${target} is outside ${origin} and was refused.`, 'Stay on the origin of ui.url');

  const executable = driver.executable();
  const videoDir = driver.hasVideo() ? 'video' : undefined;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const trace = join(dir, 'trace.zip');
  const video = join(dir, 'video.webm');
  const userDataDir = mkdtempSync(join(tmpdir(), 'factory-chrome-'));
  let stopChrome = (): Promise<void> => Promise.resolve();
  const cleanUp = async (): Promise<void> => {
    try {
      await stopChrome();
    } finally {
      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 });
    }
  };

  let page: PageDriver;
  try {
    const args = ['--headless', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, 
      '--no-first-run', '--no-default-browser-check',
      // What chromium.launch would set: no calls home and no keychain prompt.
      '--disable-background-networking', '--disable-component-update', '--use-mock-keychain', '--password-store=basic',
    ];
    // Chrome refuses to start its sandbox as root.
    if (process.getuid?.() === 0) args.push('--no-sandbox');
    const child = await spawner.spawn({ command: executable, args: [...args, 'about:blank'] });
    const kill = async (): Promise<void> => {
      await spawner.termTree(child.pid, child.startTime);
      await spawner.killTree(child.pid, child.startTime);
    };
    // Set before the row, so a row that cannot be written still stops Chrome.
    stopChrome = kill;
    const row = log.appendProcess({ run_id: runId, step: stepId, pid: child.pid, command: [executable, ...args].join(' '), start_time: child.startTime });
    stopChrome = async () => {
      await kill();
      log.endProcess(row.id);
    };
    page = await driver.connect({
      userDataDir,
      videoDir: videoDir === undefined ? undefined : join(userDataDir, videoDir),
      allows,
      exited: child.exit,
    });
  } catch (error) {
    await cleanUp();
    if (error instanceof FactoryError) throw error;
    throw sessionError('ui_browser_failed', `The browser did not start: ${reasonOf(asError(error))}`, 'Check that Chrome starts headless');
  }

  /** Leaves a page outside the origin and reports it, or a navigation the driver stopped. */
  const settle = async (): Promise<void> => {
    const blocked = page.takeBlocked();
    const here = page.url();
    if (allows(here)) {
      if (blocked !== undefined) throw refused(blocked);
      return;
    }
    // A server redirect gets past the block, which only sees its first URL.
    await page.back().catch(() => undefined);
    if (!allows(page.url())) await page.goto('about:blank');
    throw refused(here);
  };

  const act = async (what: string, action: () => Promise<void>): Promise<void> => {
    let failure: Error | undefined;
    try {
      await action();
    } catch (error) {
      failure = asError(error);
    }
    await settle();
    if (failure !== undefined) {
      throw sessionError('ui_action_failed', `${what} failed: ${reasonOf(failure)}`, 'Take a new snapshot and try again');
    }
  };

  const onRef = (what: string, ref: string, action: () => Promise<void>): Promise<void> => {
    if (!REF.test(ref)) {
      return Promise.reject(sessionError('ui_action_failed', `${what} failed: "${ref}" is not a ref.`, 'Use a ref from the snapshot'));
    }
    return act(what, action);
  };

  return {
    navigate: async (target) => {
      const next = URL.canParse(target, url) ? new URL(target, url).href : target;
      if (!allows(next)) throw refused(next);
      await act(`Opening ${next}`, () => page.goto(next));
    },
    snapshot: async () => {
      await settle();
      let text = '';
      await act('Reading the page', async () => {
        text = await page.snapshot();
      });
      // `act` settled again, so a page that moved while it was read throws before the text is returned.
      return text;
    },
    click: (ref) => onRef(`Clicking ${ref}`, ref, () => page.click(ref)),
    type: (ref, text) => onRef(`Typing into ${ref}`, ref, () => page.type(ref, text)),
    close: async () => {
      try {
        const files = videoDir === undefined ? { trace } : { trace, video };
        // A dead Chrome cannot write its files; the processes are still stopped below.
        await page.finish(files).catch(() => undefined);
      } finally {
        await cleanUp();
      }
      for (const path of [trace, video]) if (existsSync(path)) chmodSync(path, 0o600);
      // An outdated ffmpeg throws nothing and leaves no file, so the file decides.
      const recorded = videoDir !== undefined && existsSync(video) && statSync(video).size > 0;
      return { trace: existsSync(trace) ? trace : undefined, video: recorded ? video : NO_VIDEO };
    },
  };
}

interface FakeBrowserDriver extends BrowserDriver {
  readonly actions: readonly string[];
  readonly userDataDirs: readonly string[];
  url(): string;
  /** Moves the page without an action, as a script of the page would. */
  moveTo(url: string): void;
}

/**
 * A BrowserDriver that starts nothing. `links` maps a ref to the URL a click opens, `redirects` a URL to the one its
 * server answers with (which the navigation block does not see), and `snapshots` a URL to its text. `ffmpeg: false`
 * is a missing ffmpeg, `writesVideo: false` an outdated one, and `dead` a Chrome that no longer answers `finish`.
 */
export function createFakeBrowserDriver(
  options: {
    links?: Record<string, string>;
    redirects?: Record<string, string>;
    snapshots?: Record<string, string>;
    ffmpeg?: boolean;
    writesVideo?: boolean;
    dead?: boolean;
    failConnect?: boolean;
  } = {},
): FakeBrowserDriver {
  const actions: string[] = [];
  const userDataDirs: string[] = [];
  const history = ['about:blank'];
  const current = (): string => history.at(-1) ?? 'about:blank';
  let blocked: string | undefined;
  let allows: (url: string) => boolean = () => true;
  let recording = false;
  const open = (url: string): void => {
    if (allows(url)) history.push(options.redirects?.[url] ?? url);
    else blocked = url;
  };
  return {
    actions,
    userDataDirs,
    url: current,
    moveTo: (url) => void history.push(url),
    executable: () => '/fake/chrome',
    hasVideo: () => options.ffmpeg ?? true,
    connect: (connection) => {
      userDataDirs.push(connection.userDataDir);
      if (options.failConnect === true) return Promise.reject(new Error('no DevTools port'));
      ({ allows } = connection);
      recording = connection.videoDir !== undefined;
      return Promise.resolve({
        url: current,
        goto: (url) => {
          actions.push(`goto ${url}`);
          open(url);
          return Promise.resolve();
        },
        back: () => {
          history.pop();
          return Promise.resolve();
        },
        snapshot: () => Promise.resolve(options.snapshots?.[current()] ?? ''),
        click: (ref) => {
          actions.push(`click ${ref}`);
          const url = options.links?.[ref];
          if (url !== undefined) open(url);
          return Promise.resolve();
        },
        type: (ref, text) => {
          actions.push(`type ${ref} ${text}`);
          return Promise.resolve();
        },
        takeBlocked: () => {
          const url = blocked;
          blocked = undefined;
          return url;
        },
        finish: (files) => {
          if (options.dead === true) return Promise.reject(new Error('Target closed'));
          writeFileSync(files.trace, 'fake-trace');
          if (recording && files.video !== undefined && options.writesVideo !== false) writeFileSync(files.video, 'fake-video');
          return Promise.resolve();
        },
      });
    },
  };
}

/** How long Chrome has to write its DevTools port. */
const PORT_MS = 30_000;
const ACTION_MS = 10_000;

interface Registry {
  registry: { registry: { findExecutable(name: 'ffmpeg'): { executablePath(): string | undefined } } };
}

/** True when the ffmpeg that Playwright records video with is installed. It is only looked for, never downloaded. */
function hasPlaywrightFfmpeg(): boolean {
  // SAFETY: playwright-core 1.65.2 is pinned and exports this module, which has no types.
  const bundle = createRequire(import.meta.url)('playwright-core/lib/coreBundle') as Registry;
  const path = bundle.registry.registry.findExecutable('ffmpeg').executablePath();
  return path !== undefined && existsSync(path);
}

async function readDevToolsPort(userDataDir: string, exited: Promise<unknown>, deps: Deps): Promise<string> {
  let gone = false;
  void exited.then(() => {
    gone = true;
  });
  const file = join(userDataDir, 'DevToolsActivePort');
  const deadline = deps.now() + PORT_MS;
  for (;;) {
    const [port] = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
    if (port !== undefined && port !== '') return port;
    if (gone || deps.now() >= deadline) throw new Error(gone ? 'Chrome exited at once' : 'Chrome wrote no DevTools port');
    await deps.sleep(100);
  }
}

/** A click or a key may start a navigation that has not begun when the action returns. */
async function settleLoad(page: Page): Promise<void> {
  await page.waitForTimeout(250);
  await page.waitForLoadState('load', { timeout: ACTION_MS }).catch(() => undefined);
}

/** What preflight asks before a run. */
export const videoCheck: Pick<BrowserDriver, 'hasVideo'> = { hasVideo: hasPlaywrightFfmpeg };

/** `playwright-core` attached over CDP to the Chrome that the session started. */
export function createPlaywrightBrowserDriver(options: { executable: () => string; deps: Deps }): BrowserDriver {
  return {
    executable: options.executable,
    hasVideo: hasPlaywrightFfmpeg,
    connect: async ({ userDataDir, videoDir, allows, exited }) => {
      const port = await readDevToolsPort(userDataDir, exited, options.deps);
      // Loaded here so that no other command pays for it.
      const { chromium } = await import('playwright-core');
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      const contextOptions: BrowserContextOptions = { acceptDownloads: false };
      if (videoDir !== undefined) contextOptions.recordVideo = { dir: videoDir };
      const context = await browser.newContext(contextOptions);
      context.setDefaultTimeout(ACTION_MS);
      // Screenshots, not DOM snapshots: those put Cookie headers into trace.zip.
      await context.tracing.start({ screenshots: true, snapshots: false });
      let blocked: string | undefined;
      await context.route('**/*', (route) => {
        const request = route.request();
        let topLevel = true;
        try {
          topLevel = request.frame().parentFrame() === null;
        } catch {
          // The first request of a popup has no frame yet, and it is a top-level one.
        }
        if (!request.isNavigationRequest() || !topLevel || allows(request.url())) return route.continue();
        blocked ??= request.url();
        return route.abort('aborted');
      });
      const page = await context.newPage();
      // The session follows one page, so a popup is closed.
      context.on('page', (popup) => void popup.close().catch(() => undefined));
      const byRef = (ref: string) => page.locator(`aria-ref=${ref}`);
      return {
        url: () => page.url(),
        goto: async (url) => {
          await page.goto(url, { waitUntil: 'load' });
        },
        back: async () => {
          await page.goBack({ waitUntil: 'load' });
        },
        snapshot: () => page.ariaSnapshot({ mode: 'ai' }),
        click: async (ref) => {
          await byRef(ref).click();
          await settleLoad(page);
        },
        type: async (ref, text) => {
          await byRef(ref).fill(text);
          await settleLoad(page);
        },
        takeBlocked: () => {
          const url = blocked;
          blocked = undefined;
          return url;
        },
        finish: async (files) => {
          try {
            await context.tracing.stop({ path: files.trace });
            const video = page.video();
            // The video is complete only once the context is closed.
            await context.close();
            if (files.video !== undefined) await video?.saveAs(files.video);
          } finally {
            await browser.close();
          }
        },
      };
    },
  };
}
