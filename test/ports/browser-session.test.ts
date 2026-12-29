import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'vitest';

import { killRun } from '../../src/kill/kill-run.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createFakeBrowserDriver, NO_VIDEO, openBrowserSession } from '../../src/ports/browser-session.js';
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

async function open(options: Parameters<typeof createFakeBrowserDriver>[0] = {}) {
  const spawner = createFakeSpawner({ open: true });
  const driver = createFakeBrowserDriver(options);
  const ended: number[] = [];
  const rows: string[] = [];
  const dir = join(makeTempHome(), 'evidence');
  const session = await openBrowserSession({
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
  });
  return { session, spawner, driver, ended, rows, dir };
}

describe('a browser session', () => {
  test('runs Chrome through the spawner under a process row and acts on refs', async () => {
    const { session, spawner, driver, rows } = await open({ snapshots: { [URL_HOME]: '- button "Add" [ref=e2]' } });

    await session.navigate('/');
    expect(await session.snapshot()).toBe('- button "Add" [ref=e2]');
    await session.click('e2');
    await session.type('e2', 'milk');

    expect(spawner.requests[0]?.args).toEqual(expect.arrayContaining(['--headless', '--remote-debugging-port=0']));
    expect(rows).toHaveLength(1);
    expect(driver.actions).toEqual([`goto ${URL_HOME}`, 'click e2', 'type e2 milk']);
    await session.close();
  });

  test('a ref that is not a snapshot ref is refused before it reaches the page', async () => {
    const { session, driver } = await open();

    await expect(session.click('e2 >> css=a')).rejects.toMatchObject({ code: 'ui_action_failed' });
    await expect(session.type('button', 'x')).rejects.toMatchObject({ code: 'ui_action_failed' });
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
    const spawner = createFakeSpawner({ open: true });
    const driver = createFakeBrowserDriver({ failConnect: true });
    const ended: number[] = [];

    const opened = openBrowserSession({
      spawner,
      driver,
      log: { appendProcess: () => ({ id: 3 }), endProcess: (id: number) => void ended.push(id) } as never,
      runId: 'run-1',
      stepId: 'explore-1',
      url: URL_HOME,
      dir: join(makeTempHome(), 'evidence'),
    });

    await expect(opened).rejects.toMatchObject({ code: 'ui_browser_failed' });
    expect(spawner.kills).toHaveLength(1);
    expect(ended).toEqual([3]);
    expect(existsSync(driver.userDataDirs[0] ?? '')).toBe(false);
  });

  test('factory kill stops the dev server and the browser, and closing afterwards is safe', async () => {
    const state = runStateFixture();
    state.arrange('verifying');
    const spawner = createFakeSpawner({ open: true });
    const deps = createFakeDeps();
    const shared = { log: state.fx.log, runId: 'run-1', stepId: 'explore-1' };
    const server = await startDevServer({
      ...shared,
      deps,
      ui: { dev_server: 'npm run dev', url: URL_HOME, port: 5173, viewports: [] },
      cwd: makeTempHome(),
      ports: { spawner, browser: createFakeUiBrowser() },
    });
    const session = await openBrowserSession({
      ...shared,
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
