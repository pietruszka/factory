import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, test } from 'vitest';

import { killRun } from '../../src/kill/kill-run.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createFakeBrowserDriver, elementName, NO_VIDEO, openBrowserSession } from '../../src/ports/browser-session.js';
import type { SavedSession } from '../../src/ports/saved-session.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import { createFakeUiBrowser } from '../../src/ports/ui-browser.js';
import { startDevServer } from '../../src/verify/dev-server.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { withClock } from '../support/kill.js';
import { cleanupRunStateTest, runStateFixture } from '../support/run-state.js';
import { cleanupTempHomes, makeTempHome } from '../support/temp-home.js';

afterEach(async () => {
  await cleanupRunStateTest();
  cleanupTempHomes();
});

const URL_HOME = 'http://127.0.0.1:5173/';
const OUTSIDE = 'https://example.invalid/';
const REFUSED = { code: 'ui_navigation_refused' };

function launch(options: Parameters<typeof createFakeBrowserDriver>[0] = {}, session?: SavedSession) {
  const spawner = createFakeSpawner({ open: true });
  const driver = createFakeBrowserDriver(options);
  const deps = createFakeDeps();
  const ended: number[] = [];
  const rows: string[] = [];
  const dir = join(makeTempHome(), 'evidence');
  const env = { HOME: makeTempHome() };
  const opening = openBrowserSession({
    env,
    deps,
    spawner,
    driver,
    log: {
      appendProcess: (input: { command: string }) => ({ id: rows.push(input.command) }),
      endProcess: (id: number) => void ended.push(id),
    } as never,
    runId: 'run-1',
    stepId: 'explore-1',
    url: URL_HOME,
    dir,
    session,
  });
  return { opening, env, spawner, driver, deps, ended, rows, dir };
}

async function open(options: Parameters<typeof createFakeBrowserDriver>[0] = {}) {
  const launched = launch(options);
  return { ...launched, session: await launched.opening };
}

/** Lets the pending promises run, so a timer they set exists before the clock moves. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('a browser session', () => {
  test('runs Chrome through the spawner under a process row and acts on refs', async () => {
    const { session, spawner, driver, rows } = await open({ snapshots: { [URL_HOME]: '- button "Add" [ref=e2]' } });

    await session.navigate('/');
    expect(await session.snapshot()).toBe('- button "Add" [ref=e2]');
    await session.click('e2');
    await session.type('e2', 'milk');
    await session.press('e2', 'Enter');

    expect(spawner.requests[0]?.args).toEqual(expect.arrayContaining(['--headless', '--remote-debugging-port=0', '--disable-features=BackForwardCache']));
    expect(rows).toHaveLength(1);
    expect(driver.actions).toEqual([`goto ${URL_HOME}`, 'click e2', 'type e2 milk', 'press e2 Enter']);
    await session.close();
  });

  test('acts on an element by role, name and position, and refuses a role that could be read as a selector', async () => {
    const { session, driver } = await open({});

    await session.click(elementName({ role: 'button', name: 'Edit "it"', nth: 2 }));
    await expect(session.type(elementName({ role: 'textbox >> css=body' }), 'milk')).rejects.toMatchObject({ code: 'ui_action_failed' });

    expect(driver.actions).toEqual(['click button "Edit \\"it\\"" (2)']);
    await session.close();
  });

  test('a saved login is given to Chrome, whose profile is a 0700 folder of the run that close removes', async () => {
    const login: SavedSession = { cookies: [], origins: [{ origin: 'http://127.0.0.1:5173', localStorage: [{ name: 'token', value: 'example' }] }] };
    const { opening, env, driver } = launch({}, login);
    const session = await opening;
    const folder = join(env.HOME, '.cache', 'factory', 'chrome', 'run-1');

    expect(driver.sessions).toEqual([login]);
    expect(dirname(driver.userDataDirs[0] ?? '')).toBe(folder);
    for (const path of [folder, driver.userDataDirs[0] ?? '']) expect(statSync(path).mode & 0o777).toBe(0o700);
    await session.close();

    expect(existsSync(folder)).toBe(false);
  });

  test('a ref that is not a snapshot ref, or a key that is not listed, is refused before it reaches the page', async () => {
    const { session, driver } = await open();

    await expect(session.click('e2 >> css=a')).rejects.toMatchObject({ code: 'ui_action_failed' });
    await expect(session.type('button', 'x')).rejects.toMatchObject({ code: 'ui_action_failed' });
    await expect(session.press('button', 'Enter')).rejects.toMatchObject({ code: 'ui_action_failed' });
    await expect(session.press('e2', 'Control+W')).rejects.toMatchObject({ code: 'ui_action_failed', message: expect.stringContaining('is not one of Enter, Escape') });
    expect(driver.actions).toEqual([]);
    await session.close();
  });

  test('close writes trace.zip and video.webm with mode 0600 and stops Chrome', async () => {
    const { session, spawner, driver, ended, dir } = await open();

    const result = await session.close();

    expect(result).toEqual({ trace: join(dir, 'trace.zip'), video: join(dir, 'video.webm') });
    for (const name of ['trace.zip', 'video.webm']) expect(statSync(join(dir, name)).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(spawner.terms).toEqual([{ pid: 1000, startTime: 'start of 1000' }]);
    expect(spawner.kills).toEqual([{ pid: 1000, startTime: 'start of 1000' }]);
    expect(ended).toEqual([1]);
    expect(existsSync(driver.userDataDirs[0] ?? '')).toBe(false);
  });

  test('without ffmpeg the session still works and reports no video', async () => {
    const { session, dir } = await open({ ffmpeg: false });

    await session.navigate('/');
    const result = await session.close();

    expect(result).toEqual({ trace: join(dir, 'trace.zip'), video: NO_VIDEO });
    expect(existsSync(join(dir, 'video.webm'))).toBe(false);
  });

  test('says when the recorded page started, by the clock of the run, and null when nothing is recorded', async () => {
    const recorded = await open();
    const start = recorded.deps.now();
    recorded.deps.advance(3000);
    expect(recorded.session.videoStartedAt).toBe(start);
    await recorded.session.close();

    const { session } = await open({ ffmpeg: false });
    expect(session.videoStartedAt).toBeNull();
    await session.close();
  });

  test('an ffmpeg that leaves no file also reports no video', async () => {
    const { session } = await open({ writesVideo: false });

    expect((await session.close()).video).toBe(NO_VIDEO);
  });

  test('navigating outside the origin of ui.url is refused before the page is asked', async () => {
    const { session, driver } = await open();

    await expect(session.navigate(OUTSIDE)).rejects.toMatchObject(REFUSED);
    await expect(session.navigate('http://127.0.0.1:9999/')).rejects.toMatchObject(REFUSED);
    expect(driver.actions).toEqual([]);
    await session.close();
  });

  test('a click on a link to another origin is refused and the page stays', async () => {
    const { session, driver } = await open({ links: { e3: OUTSIDE } });
    await session.navigate('/');

    await expect(session.click('e3')).rejects.toMatchObject(REFUSED);
    expect(driver.url()).toBe(URL_HOME);
    await session.close();
  });

  test('a redirect to another origin is left, refused, and its snapshot is never returned', async () => {
    const start = `${URL_HOME}out`;
    const { session, driver } = await open({
      links: { e3: start },
      redirects: { [start]: OUTSIDE },
      snapshots: { [OUTSIDE]: 'foreign text' },
    });
    await session.navigate('/');

    await expect(session.click('e3')).rejects.toMatchObject(REFUSED);
    expect(driver.url()).toBe(URL_HOME);
    await expect(session.navigate('/out')).rejects.toMatchObject(REFUSED);
    expect(driver.url()).toBe(URL_HOME);
    await session.close();
  });

  test('a page that moved to another origin on its own gives no snapshot', async () => {
    const { session, driver } = await open({ snapshots: { [OUTSIDE]: 'foreign text' } });
    await session.navigate('/');
    driver.moveTo(OUTSIDE);

    await expect(session.snapshot()).rejects.toMatchObject(REFUSED);
    await session.close();
  });

  test('close still stops everything when Chrome is already dead', async () => {
    const { session, spawner, driver, ended, dir } = await open({ dead: true });

    const result = await session.close();

    expect(result).toEqual({ trace: undefined, video: NO_VIDEO });
    expect(spawner.kills).toHaveLength(1);
    expect(ended).toEqual([1]);
    expect(existsSync(driver.userDataDirs[0] ?? '')).toBe(false);
    expect(existsSync(join(dir, 'trace.zip'))).toBe(false);
  });

  test('a failed connect stops Chrome, ends its row and removes its folder', async () => {
    const { opening, spawner, driver, ended } = launch({ failConnect: true });

    await expect(opening).rejects.toMatchObject({ code: 'ui_browser_failed' });
    expect(spawner.kills).toHaveLength(1);
    expect(ended).toEqual([1]);
    expect(existsSync(driver.userDataDirs[0] ?? '')).toBe(false);
  });

  test('a connect that never settles is given up and Chrome is stopped', async () => {
    const { opening, spawner, driver, deps, ended } = launch({ hangs: 'connect' });
    const failed = expect(opening).rejects.toMatchObject({ code: 'ui_browser_failed' });
    await flush();

    deps.advance(45_000);

    await failed;
    expect(spawner.kills).toHaveLength(1);
    expect(ended).toEqual([1]);
    expect(existsSync(driver.userDataDirs[0] ?? '')).toBe(false);
  });

  test('close gives up on a frozen Chrome and still stops it', async () => {
    const { session, spawner, driver, deps, ended } = await open({ hangs: 'finish' });
    const closing = session.close();

    deps.advance(15_000);

    expect(await closing).toEqual({ trace: undefined, video: NO_VIDEO });
    expect(spawner.kills).toHaveLength(1);
    expect(ended).toEqual([1]);
    expect(existsSync(driver.userDataDirs[0] ?? '')).toBe(false);
  });

  test('a new tab of the same origin is followed in the one page', async () => {
    const next = `${URL_HOME}docs`;
    const { session, driver } = await open({ popups: { e3: next }, snapshots: { [next]: 'docs' } });
    await session.navigate('/');

    await session.click('e3');

    expect(driver.url()).toBe(next);
    expect(await session.snapshot()).toBe('docs');
    await session.close();
  });

  test('a new tab that ends on another origin is refused', async () => {
    const start = `${URL_HOME}out`;
    const { session, driver } = await open({ popups: { e3: start, e4: OUTSIDE }, redirects: { [start]: OUTSIDE } });
    await session.navigate('/');

    await expect(session.click('e3')).rejects.toMatchObject(REFUSED);
    await expect(session.click('e4')).rejects.toMatchObject(REFUSED);
    expect(driver.url()).toBe(URL_HOME);
    await session.close();
  });

  test('a server that does not answer is a page that did not load, not a refusal', async () => {
    const dead = `${URL_HOME}dead`;
    const { session } = await open({ links: { e3: dead }, popups: { e4: dead }, down: [dead] });
    const unloaded = { code: 'ui_action_failed', message: expect.stringContaining('the page did not load') };

    await expect(session.navigate('/dead')).rejects.toMatchObject(unloaded);
    await session.navigate('/');
    await expect(session.click('e4')).rejects.toMatchObject(unloaded);
    await expect(session.click('e3')).rejects.toMatchObject(unloaded);
    await session.close();
  });

  test('a blank page that cannot be opened still gives the refusal', async () => {
    const { session, driver } = await open({ down: ['about:blank'] });
    driver.moveTo(OUTSIDE);
    driver.moveTo(OUTSIDE);

    await expect(session.snapshot()).rejects.toMatchObject(REFUSED);
    await session.close();
  });

  test('a frame of another origin is stopped without a refusal', async () => {
    const { session, driver } = await open();
    await session.navigate('/');

    expect(driver.loadFrame(OUTSIDE)).toBe(false);
    for (const url of [`${URL_HOME}frame`, 'about:srcdoc', 'data:text/html,x', `blob:${URL_HOME}1`]) {
      expect(driver.loadFrame(url)).toBe(true);
    }
    await session.snapshot();
    await session.close();
  });

  test('a refusal names the origin and path only', async () => {
    const { session } = await open();

    const refusal = session.navigate('https://example.invalid/login?code=secret&state=s#token');

    await expect(refusal).rejects.toMatchObject({
      message: `Navigation to https://example.invalid/login is outside http://127.0.0.1:5173 and was refused.`,
    });
    await session.close();
  });

  test('factory kill stops the dev server and the browser, and closing afterwards is safe', async () => {
    const state = runStateFixture();
    state.arrange('verifying');
    const spawner = createFakeSpawner({ open: true });
    const deps = createFakeDeps();
    const shared = { env: state.fx.sb.env, log: state.fx.log, runId: 'run-1', stepId: 'explore-1' };
    const server = await startDevServer({
      ...shared,
      deps,
      ui: { dev_server: 'npm run dev', url: URL_HOME, port: 5173, viewports: [] },
      cwd: makeTempHome(),
      ports: { spawner, browser: createFakeUiBrowser(), pages: createFakeBrowserDriver() },
    });
    const session = await openBrowserSession({
      ...shared,
      deps,
      spawner,
      driver: createFakeBrowserDriver({ dead: true }),
      url: URL_HOME,
      dir: join(makeTempHome(), 'evidence'),
    });
    const openRows = () => state.rows('SELECT pid FROM processes WHERE ended_at IS NULL').map((row) => row.pid);
    expect(openRows()).toEqual([1000, 1001]);

    await withClock(killRun({ run: state.run, spawner, processTable: createFakeProcessTable(), graceMs: 10 }), state.fx.deps);
    expect(spawner.terms.map(({ pid }) => pid)).toEqual([1000, 1001]);
    await session.close();
    await server.stop();

    expect(openRows()).toEqual([]);
  });
});
