import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import type { BrowserContextOptions, ElementHandle, Locator, Page } from 'playwright-core';
import { z } from 'zod';

import type { EventLog } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError } from '../platform/errors.js';
import { chromeFolder, removeChromeProfile } from './chrome-profiles.js';
import type { SavedSession } from './saved-session.js';
import type { Spawner } from './spawner.js';

/** What a session reports instead of a video path when there is none. */
export const NO_VIDEO = 'no video';

/**
 * An element that need not be on the page yet when the snapshot is taken, for use in place of a ref: `button "Edit" (2)`.
 * Without a name, every element with the role matches: `textbox (only)` or `textbox (1)`. `nth` counts from 1, from the top of the page, among those that match.
 */
export const elementName = ({ role, name, nth }: { role: string; name?: string; nth?: number }): string =>
  `${role}${name === undefined ? '' : ` ${JSON.stringify(name)}`}${nth === undefined ? (name === undefined ? ' (only)' : '') : ` (${nth})`}`;

/** The one page of a running Chrome. The session puts the origin rule around it. */
export interface PageDriver {
  /** The URL of the main frame. */
  url(): string;
  goto(url: string): Promise<void>;
  back(): Promise<void>;
  /** The accessibility tree, with refs such as `[ref=e2]`. Of the refs before it, only those in `keep` surely still work. */
  snapshot(keep: readonly string[]): Promise<string>;
  /** `ref` is one of the last snapshot, or an `elementName`. */
  click(ref: string): Promise<void>;
  type(ref: string, text: string): Promise<void>;
  press(ref: string, key: string): Promise<void>;
  /** A URL whose navigation was stopped since the last call. */
  takeBlocked(): string | undefined;
  /** Closes the new tabs opened since the last call and gives where the last one ended. */
  takePopup(): Promise<string | undefined>;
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
    /** The saved login to start with. One that Chrome refuses is left out. */
    session?: SavedSession;
    /** Whether the page, or a frame in it, may navigate there. */
    allows: (url: string, inFrame: boolean) => boolean;
    /** Settles when Chrome exits. */
    exited: Promise<unknown>;
    /** Called when the video begins. */
    recording: () => void;
  }): Promise<PageDriver>;
  /** Resolves once the Chrome on `userDataDir` can be attached to. */
  ready(userDataDir: string, exited: Promise<unknown>): Promise<void>;
  /** Every cookie of the running Chrome on `userDataDir`, and the storage of at least `origin`. Leaves Chrome open. */
  readSession(userDataDir: string, origin: string): Promise<SavedSession>;
}

export interface BrowserSession {
  /** Where the page is now. */
  url(): string;
  /** `url` may be relative to the URL the session was opened with. */
  navigate(url: string): Promise<void>;
  /** `keep` are refs of the snapshot before that must still work after this one. */
  snapshot(keep?: readonly string[]): Promise<string>;
  /** `ref` is one of the last snapshot, or an `elementName`. */
  click(ref: string): Promise<void>;
  type(ref: string, text: string): Promise<void>;
  /** `key` is one of `KEYS`. */
  press(ref: string, key: string): Promise<void>;
  /** When the video begins, by `Deps`. Null when the session does not record. */
  videoStartedAt: number | null;
  /** Writes the files and stops Chrome. Safe when Chrome is already gone. */
  close(): Promise<{ trace: string | undefined; video: string }>;
}

/** What every Chrome of a run needs. */
export interface ChromeOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  spawner: Spawner;
  driver: BrowserDriver;
  log: EventLog;
  runId: string;
  /** Names the process row of Chrome. */
  stepId: string;
}

interface OpenBrowserSessionOptions extends ChromeOptions {
  /** `ui.url`. Its origin is the only one a page may be on. */
  url: string;
  /** The folder for `trace.zip` and `video.webm`. */
  dir: string;
  /** The saved login to start with. */
  session?: SavedSession;
}

const sessionError = (code: string, message: string, next: string): FactoryError =>
  new FactoryError({ code, message, where: 'ui', next, exitCode: 1 });

/** Origin and path only: the query of a login redirect can carry its code. */
export const shown = (url: string): string => {
  if (!URL.canParse(url)) return 'an address that is not a URL';
  const { origin, pathname, protocol } = new URL(url);
  return origin === 'null' ? protocol : `${origin}${pathname}`;
};

/** The first line only: the rest of a Playwright message repeats the call, typed text included. */
const reasonOf = (error: Error): string => (error.message.split('\n')[0] ?? '').replace(/https?:\/\/[^\s"')]+/g, shown);

/** Chrome's own error page, which a server that does not answer leaves behind. */
const isErrorPage = (url: string): boolean => url.startsWith('chrome-error:');

/** `work`, unless it takes longer than `ms`. A late failure of `work` is dropped. */
export function within<T>(deps: Deps, ms: number, work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = deps.setTimer(() => reject(new Error(`Chrome did not answer within ${ms / 1000} s`)), ms);
    void work.then(resolve, reject).finally(() => deps.clearTimer(timer));
  });
}

const asError = <T>(thrown: T): Error => (thrown instanceof Error ? thrown : new Error(String(thrown)));

/** A ref from `snapshot`. Anything else could be read as a selector. */
const REF = /^(f\d+)?e\d+$/;
/** What `elementName` gives. Never a role alone, which could be read as a selector. */
const ELEMENT = /^([a-z]+)(?= )(?: ("(?:[^"\\]|\\.)*"))?(?: \((?:only|(\d+))\))?$/;

/** No modifiers, so that a key works on the page and never on Chrome. */
export const KEYS = ['Enter', 'Escape', 'Tab', 'Space', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

/**
 * Starts Chrome on `userDataDir` with a process row, so that `factory kill` stops it, and waits for `ready`. When this
 * throws, Chrome is stopped and its folder removed, which `cleanUp` does later.
 */
export async function launchChrome<T>(
  options: ChromeOptions & { userDataDir: string; args: readonly string[]; background?: boolean },
  ready: (exited: Promise<unknown>) => Promise<T>,
): Promise<{ value: T; cleanUp: () => Promise<void> }> {
  const { deps, spawner, driver, log, runId, stepId, userDataDir, background } = options;
  let stopChrome = (): Promise<void> => Promise.resolve();
  const cleanUp = async (): Promise<void> => {
    try {
      await stopChrome();
    } finally {
      removeChromeProfile(userDataDir);
      try {
        rmdirSync(dirname(userDataDir));
      } catch {
        // Another Chrome of the run is in it.
      }
    }
  };
  try {
    const executable = driver.executable();
    const args = ['--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, '--no-first-run', '--no-default-browser-check',
      // What chromium.launch would set: no calls home and no keychain prompt.
      '--disable-background-networking', '--disable-component-update', '--use-mock-keychain', '--password-store=basic',
    ];
    // Chrome refuses to start its sandbox as root.
    if (process.getuid?.() === 0) args.push('--no-sandbox');
    args.push(...options.args);
    const child = await spawner.spawn({ command: executable, args, background });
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
    return { value: await within(deps, CONNECT_MS, ready(child.exit)), cleanUp };
  } catch (error) {
    await cleanUp();
    if (error instanceof FactoryError) throw error;
    throw sessionError('ui_browser_failed', `The browser did not start: ${reasonOf(asError(error))}`, 'Check that Chrome starts on this machine');
  }
}

/**
 * Starts a headless Chrome and returns a session that stays on the origin of `url`. `close` removes the Chrome profile.
 */
export async function openBrowserSession(options: OpenBrowserSessionOptions): Promise<BrowserSession> {
  const { env, deps, driver, runId, url, dir, session } = options;
  const origin = new URL(url).origin;
  const allows = (target: string, inFrame = false): boolean =>
    target === 'about:blank' ||
    (inFrame && /^(about|data|blob):/.test(target)) ||
    (URL.canParse(target) && new URL(target).origin === origin);
  const refused = (target: string): FactoryError =>
    sessionError('ui_navigation_refused', `Navigation to ${shown(target)} is outside ${origin} and was refused.`, 'Stay on the origin of ui.url');

  const records = driver.hasVideo();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const trace = join(dir, 'trace.zip');
  const video = join(dir, 'video.webm');
  const profiles = chromeFolder(env, runId);
  mkdirSync(profiles, { recursive: true, mode: 0o700 });
  const userDataDir = mkdtempSync(join(profiles, 'session-'));
  const videoDir = records ? join(userDataDir, 'video') : undefined;
  let videoStartedAt: number | null = null;
  const recording = (): void => {
    videoStartedAt = options.deps.now();
  };
  const { value: page, cleanUp } = await launchChrome(
    {
      ...options,
      userDataDir,
      // A page restored from the back/forward cache never fires `load`, so `goBack` after a refusal would wait its whole limit.
      args: ['--headless', '--disable-features=BackForwardCache', 'about:blank'],
    },
    (exited) => driver.connect({ userDataDir, videoDir, session, allows, exited, recording }),
  );

  /** Follows a new tab, leaves a page outside the origin, and reports what did not load or was refused. */
  const settle = async (): Promise<void> => {
    const popup = await page.takePopup();
    let loaded = popup === undefined || !isErrorPage(popup);
    if (popup !== undefined && allows(popup)) {
      // shortcut: the new tab is reopened by its URL, so a POST body and `window.opener` are lost; follow the tab
      // itself when a UI needs either.
      await page.goto(popup).catch(() => {
        loaded = false;
      });
    }
    const blocked = page.takeBlocked() ?? (popup !== undefined && !allows(popup) && !isErrorPage(popup) ? popup : undefined);
    const here = page.url();
    if (isErrorPage(here) || (blocked === undefined && !loaded)) {
      throw sessionError('ui_action_failed', 'The browser failed: the page did not load.', 'Check that the UI server answers');
    }
    if (allows(here)) {
      if (blocked !== undefined) throw refused(blocked);
      return;
    }
    // A server redirect gets past the block, which only sees its first URL.
    await page.back().catch(() => undefined);
    if (!allows(page.url())) await page.goto('about:blank').catch(() => undefined);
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
    if (!REF.test(ref) && !ELEMENT.test(ref)) {
      return Promise.reject(sessionError('ui_action_failed', `${what} failed: "${ref}" is not a ref.`, 'Use a ref from the snapshot'));
    }
    return act(what, action);
  };

  return {
    url: () => page.url(),
    videoStartedAt,
    navigate: async (target) => {
      const next = URL.canParse(target, url) ? new URL(target, url).href : target;
      if (!allows(next)) throw refused(next);
      await act(`Opening ${shown(next)}`, () => page.goto(next));
    },
    snapshot: async (keep = []) => {
      await settle();
      let text = '';
      await act('Reading the page', async () => {
        text = await page.snapshot(keep.filter((ref) => REF.test(ref)));
      });
      // `act` settled again, so a page that moved while it was read throws before the text is returned.
      return text;
    },
    click: (ref) => onRef(`Clicking ${ref}`, ref, () => page.click(ref)),
    type: (ref, text) => onRef(`Typing into ${ref}`, ref, () => page.type(ref, text)),
    press: async (ref, key) => {
      if (!KEYS.includes(key)) throw sessionError('ui_action_failed', `Pressing "${key}" failed: it is not one of ${KEYS.join(', ')}.`, 'Use one of the listed keys');
      await onRef(`Pressing ${key} on ${ref}`, ref, () => page.press(ref, key));
    },
    close: async () => {
      try {
        const files = records ? { trace, video } : { trace };
        // A dead or frozen Chrome cannot write its files; the processes are still stopped below.
        await within(deps, FINISH_MS, page.finish(files)).catch(() => undefined);
      } finally {
        await cleanUp();
      }
      for (const path of [trace, video]) if (existsSync(path)) chmodSync(path, 0o600);
      // An outdated ffmpeg throws nothing and leaves no file, so the file decides.
      const recorded = records && existsSync(video) && statSync(video).size > 0;
      return { trace: existsSync(trace) ? trace : undefined, video: recorded ? video : NO_VIDEO };
    },
  };
}

interface FakeBrowserDriver extends BrowserDriver {
  readonly actions: readonly string[];
  readonly userDataDirs: readonly string[];
  /** The saved login each `connect` got. */
  readonly sessions: ReadonlyArray<SavedSession | undefined>;
  url(): string;
  /** Moves the page without an action, as a script of the page would. */
  moveTo(url: string): void;
  /** Navigates a frame of the page. False when it was stopped. */
  loadFrame(url: string): boolean;
}

/**
 * A BrowserDriver that starts nothing. `links` maps a ref to the URL a click opens, `redirects` a URL to the one its
 * server answers with (which the navigation block does not see), and `snapshots` a URL to its text. `popups` maps a
 * ref to the URL a click opens in a new tab, and `down` lists URLs that do not load. `ffmpeg: false` is a missing
 * ffmpeg, `writesVideo: false` an outdated one, `dead` a Chrome that fails `finish`, `hangs` a call that never
 * settles, and `login` what an open login window holds.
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
    popups?: Record<string, string>;
    down?: readonly string[];
    hangs?: 'connect' | 'finish';
    login?: SavedSession;
  } = {},
): FakeBrowserDriver {
  const actions: string[] = [];
  const userDataDirs: string[] = [];
  const sessions: Array<SavedSession | undefined> = [];
  const history = ['about:blank'];
  const current = (): string => history.at(-1) ?? 'about:blank';
  let blocked: string | undefined;
  let popup: string | undefined;
  let allows: (url: string, inFrame: boolean) => boolean = () => true;
  let recording = false;
  const errorPage = 'chrome-error://chromewebdata/';
  const isDown = (url: string): boolean => options.down?.includes(url) ?? false;
  /** Where a navigation ends, or nothing when it was stopped. */
  const load = (url: string): string | undefined => {
    if (!allows(url, false)) {
      blocked = url;
      return undefined;
    }
    return isDown(url) ? errorPage : (options.redirects?.[url] ?? url);
  };
  const open = (url: string): void => {
    const end = load(url);
    if (end !== undefined) history.push(end);
  };
  return {
    actions,
    userDataDirs,
    sessions,
    url: current,
    moveTo: (url) => void history.push(url),
    loadFrame: (url) => allows(url, true),
    executable: () => '/fake/chrome',
    hasVideo: () => options.ffmpeg ?? true,
    ready: (userDataDir) => {
      userDataDirs.push(userDataDir);
      return options.failConnect === true ? Promise.reject(new Error('Chrome exited at once')) : Promise.resolve();
    },
    readSession: () => (options.login === undefined ? Promise.reject(new Error('connect ECONNREFUSED')) : Promise.resolve(options.login)),
    connect: (connection) => {
      userDataDirs.push(connection.userDataDir);
      sessions.push(connection.session);
      if (options.failConnect === true) return Promise.reject(new Error('no DevTools port'));
      ({ allows } = connection);
      recording = connection.videoDir !== undefined;
      if (recording) connection.recording();
      if (options.hangs === 'connect') return new Promise<never>(() => undefined);
      return Promise.resolve({
        url: current,
        goto: (url) => {
          actions.push(`goto ${url}`);
          open(url);
          return isDown(url) ? Promise.reject(new Error('net::ERR_CONNECTION_REFUSED')) : Promise.resolve();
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
          const tab = options.popups?.[ref];
          if (tab !== undefined) popup = load(tab);
          return Promise.resolve();
        },
        type: (ref, text) => {
          actions.push(`type ${ref} ${text}`);
          return Promise.resolve();
        },
        press: (ref, key) => {
          actions.push(`press ${ref} ${key}`);
          return Promise.resolve();
        },
        takeBlocked: () => {
          const url = blocked;
          blocked = undefined;
          return url;
        },
        takePopup: () => {
          const url = popup;
          popup = undefined;
          return Promise.resolve(url);
        },
        finish: (files) => {
          if (options.hangs === 'finish') return new Promise<never>(() => undefined);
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
/** How long a named element may take to appear. Shorter than an action, because the name can be a wrong guess. */
const FIND_MS = 3_000;
/** How long `connect` has, the wait for the port included, and how long writing the files has. */
export const CONNECT_MS = 45_000;
const FINISH_MS = 15_000;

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

/** Where the Chrome on `userDataDir` listens. Its id keeps a recycled port of another Chrome from being attached to. */
function devToolsUrl(userDataDir: string): string | undefined {
  const file = join(userDataDir, 'DevToolsActivePort');
  const [port, path] = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
  return port === undefined || path === undefined || path === '' ? undefined : `ws://127.0.0.1:${port}${path}`;
}

async function waitForDevTools(userDataDir: string, exited: Promise<unknown>, deps: Deps): Promise<string> {
  let gone = false;
  void exited.then(() => {
    gone = true;
  });
  const deadline = deps.now() + PORT_MS;
  for (;;) {
    const url = devToolsUrl(userDataDir);
    if (url !== undefined) return url;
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
    ready: async (userDataDir, exited) => {
      await waitForDevTools(userDataDir, exited, options.deps);
    },
    readSession: async (userDataDir, origin) => {
      const endpoint = devToolsUrl(userDataDir);
      if (endpoint === undefined) throw new Error('The login window is not open');
      const { chromium } = await import('playwright-core');
      const browser = await chromium.connectOverCDP(endpoint);
      try {
        const [context] = browser.contexts();
        if (context === undefined) throw new Error('The login window is not open');
        // `storageState` only knows the origins it saw since it attached, and the window can be on another one by now.
        const page = await context.newPage();
        await page.route('**/*', (route) => route.fulfill({ body: '' }));
        // Cookies are worth keeping without the storage.
        await page.goto(origin).catch(() => undefined);
        const state = await context.storageState();
        await page.close();
        return state;
      } finally {
        // Only lets go of a Chrome that was attached to.
        await browser.close();
      }
    },
    connect: async ({ userDataDir, videoDir, session, allows, exited, recording }) => {
      const endpoint = await waitForDevTools(userDataDir, exited, options.deps);
      // Loaded here so that no other command pays for it.
      const { chromium } = await import('playwright-core');
      const browser = await chromium.connectOverCDP(endpoint);
      const contextOptions: BrowserContextOptions = { acceptDownloads: false };
      if (videoDir !== undefined) contextOptions.recordVideo = { dir: videoDir };
      // Its error could name a cookie, and a login that Chrome refuses is only a login to ask for again.
      const context = await browser.newContext({ ...contextOptions, storageState: session }).catch(() => browser.newContext(contextOptions));
      context.setDefaultTimeout(ACTION_MS);
      // Screenshots, not DOM snapshots: those put Cookie headers into trace.zip.
      await context.tracing.start({ screenshots: true, snapshots: false });
      let blocked: string | undefined;
      await context.route('**/*', (route) => {
        const request = route.request();
        let inFrame = false;
        try {
          inFrame = request.frame().parentFrame() !== null;
        } catch {
          // The first request of a popup has no frame yet, and it is a top-level one.
        }
        if (!request.isNavigationRequest() || allows(request.url(), inFrame)) return route.continue();
        // A foreign frame is stopped silently: the page itself went nowhere.
        if (!inFrame) blocked ??= request.url();
        return route.abort('aborted');
      });
      const page = await context.newPage();
      if (videoDir !== undefined) {
        // The video begins at the first painted frame. Without this one, that is the start page, after the time it took to load.
        recording();
        await page.evaluate("document.documentElement.style.background = '#fefefe'");
      }
      // The session follows one page, so a new tab is closed and the session told where it went.
      const popups: Promise<string | undefined>[] = [];
      const closePopup = async (popup: Page): Promise<string | undefined> => {
        await popup.waitForLoadState('load', { timeout: ACTION_MS }).catch(() => undefined);
        const url = popup.url();
        await popup.close().catch(() => undefined);
        return url === '' || url === 'about:blank' ? undefined : url;
      };
      context.on('page', (popup) => void popups.push(closePopup(popup)));
      // Dismissed by default, so an action behind a confirm() would seem to do nothing.
      context.on('dialog', (dialog) => void dialog.accept().catch(() => undefined));
      // A new snapshot gives an element whose name changed a new ref, so what an old ref must still reach is held here.
      let held = new Map<string, ElementHandle>();
      const find = async (ref: string): Promise<Locator | ElementHandle> => {
        if (REF.test(ref)) {
          const element = held.get(ref) ?? (await page.locator(`aria-ref=${ref}`).elementHandles())[0];
          if (element === undefined) throw new Error('the page has no element with this ref any more');
          return element;
        }
        const [, role, name, nth] = ELEMENT.exec(ref) ?? [];
        // shortcut: the main frame only; an element in a frame needs a ref. Search the frames when a UI needs it.
        // SAFETY: the page has no element with an unknown role, so one is only not found.
        const all = page.getByRole(role as Parameters<Page['getByRole']>[0], { name: name === undefined ? undefined : z.string().parse(JSON.parse(name)), exact: true });
        const one = all.nth(Number(nth ?? 1) - 1);
        await one.waitFor({ state: 'attached', timeout: FIND_MS }).catch(() => {
          throw new Error('the page has no such element');
        });
        const count = await all.count();
        if (nth === undefined && count > 1) throw new Error(`${count} elements match, so "nth" must say which`);
        return one;
      };
      return {
        url: () => page.url(),
        goto: async (url) => {
          try {
            await page.goto(url, { waitUntil: 'load' });
          } catch (error) {
            // Chrome commits its error page late, where it would interrupt the next navigation.
            await settleLoad(page);
            throw error;
          }
        },
        back: async () => {
          await page.goBack({ waitUntil: 'load' });
        },
        snapshot: async (keep) => {
          const next = new Map<string, ElementHandle>();
          for (const ref of keep) {
            const element = held.get(ref) ?? (await page.locator(`aria-ref=${ref}`).elementHandles())[0];
            if (element !== undefined) next.set(ref, element);
          }
          held = next;
          return page.ariaSnapshot({ mode: 'ai' });
        },
        click: async (ref) => {
          await (await find(ref)).click();
          await settleLoad(page);
        },
        type: async (ref, text) => {
          await (await find(ref)).fill(text);
          await settleLoad(page);
        },
        press: async (ref, key) => {
          await (await find(ref)).press(key);
          await settleLoad(page);
        },
        takeBlocked: () => {
          const url = blocked;
          blocked = undefined;
          return url;
        },
        takePopup: async () => (await Promise.all(popups.splice(0))).filter((url) => url !== undefined).at(-1),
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
