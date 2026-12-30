import { existsSync, mkdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'vitest';

import { abandonRun } from '../../src/abandon/abandon-run.js';
import { killRun, profileLeftLine } from '../../src/kill/kill-run.js';
import { createFakeBrowserDriver } from '../../src/ports/browser-session.js';
import { openLoginWindow, readLoginWindow } from '../../src/ports/login-window.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { readSavedSession, saveSession, type SavedSession } from '../../src/ports/saved-session.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import { createFakeUiBrowser } from '../../src/ports/ui-browser.js';
import { startDevServer } from '../../src/verify/dev-server.js';
import { withClock } from '../support/kill.js';
import { cleanupRunStateTest, runStateFixture } from '../support/run-state.js';
import { makeTempHome } from '../support/temp-home.js';
import { eventsOf } from '../support/worktree-fixture.js';

afterEach(cleanupRunStateTest);

const UI = 'http://localhost:5173/';
const cookie = (name: string, domain: string): SavedSession['cookies'][number] => ({
  name,
  value: `value of ${name}`,
  domain,
  path: '/',
  expires: -1,
  httpOnly: true,
  secure: false,
  sameSite: 'Lax',
});
const storage = (origin: string) => ({ origin, localStorage: [{ name: 'token', value: 'example' }] });

/** A run in `reviewing` with what one Chrome of it needs. */
function setup(options: Parameters<typeof createFakeBrowserDriver>[0] = {}) {
  const state = runStateFixture();
  state.arrange('reviewing');
  const { env } = state.fx.sb;
  const spawner = createFakeSpawner({ open: true });
  const driver = createFakeBrowserDriver(options);
  const at = { env, deps: state.fx.deps, log: state.fx.log, runId: 'run-1', stepId: 'explore-1', spawner, driver };
  const chrome = join(state.fx.sb.home, 'cache', 'chrome');
  const openRows = () => state.rows('SELECT pid FROM processes WHERE ended_at IS NULL');
  const stop = { run: state.run, spawner, processTable: createFakeProcessTable(), graceMs: 10 };
  return { state, env, at, spawner, driver, chrome, openRows, stop };
}

/** The dev server and the login window of a run that stopped as `needs_human`. */
async function waiting() {
  const box = setup();
  const { state, at, spawner, driver } = box;
  const ui = { dev_server: 'npm run dev', url: UI, port: 5173, viewports: [] };
  await startDevServer({ ...at, ui, cwd: makeTempHome(), ports: { spawner, browser: createFakeUiBrowser(), pages: driver }, background: true });
  await openLoginWindow({ ...at, url: UI });
  state.arrange('needs_human');
  return box;
}

describe('the login window', () => {
  test('is a visible Chrome in the background on the origin and path only, with its own row and 0700 profile', async () => {
    const { at, spawner, chrome, state } = setup();

    await openLoginWindow({ ...at, url: `${UI}login?code=secret#token` });

    const profile = join(chrome, 'run-1', 'login');
    const [request] = spawner.requests;
    expect(request?.background).toBe(true);
    expect(request?.args).not.toContain('--headless');
    expect(request?.args).toContain(`--user-data-dir=${profile}`);
    expect(request?.args.at(-1)).toBe(`${UI}login`);
    expect(state.rows('SELECT step, pid, ended_at FROM processes')).toEqual([{ step: 'explore-1', pid: 1000, ended_at: null }]);
    expect(statSync(profile).mode & 0o777).toBe(0o700);
    expect(spawner.terms).toEqual([]);
  });

  test('one that does not start is stopped, and leaves no open row and no profile', async () => {
    const { at, spawner, chrome, openRows } = setup({ failConnect: true });

    await expect(openLoginWindow({ ...at, url: UI })).rejects.toMatchObject({ code: 'ui_browser_failed', message: expect.stringContaining('Chrome exited at once') });

    expect(spawner.kills).toHaveLength(1);
    expect(openRows()).toEqual([]);
    expect(existsSync(join(chrome, 'run-1'))).toBe(false);
  });

  test('one that is gone has no login to read', async () => {
    const { at } = setup();

    expect(await readLoginWindow({ ...at, url: UI })).toBeUndefined();
  });

  test.each([
    ['http://localhost:5173/', ['localhost'], 'http://localhost:5173'],
    ['https://app.example.com/', ['app.example.com', '.app.example.com', '.example.com'], 'https://app.example.com'],
  ])('the login for %s has only the cookies of its host and the storage of its origin', async (url, domains, origin) => {
    const others = ['localhost', 'app.example.com', '.app.example.com', '.example.com', 'example.com', '.pp.example.com', '.sso.example.com', 'sso.invalid'];
    const login = {
      cookies: others.map((domain) => cookie(`of ${domain}`, domain)),
      origins: ['http://localhost:5173', 'http://localhost:9000', 'https://app.example.com', 'https://sso.invalid'].map(storage),
    };
    const { at } = setup({ login });

    const read = await readLoginWindow({ ...at, url });

    expect(read?.cookies.map(({ domain }) => domain)).toEqual(domains);
    expect(read?.origins).toEqual([storage(origin)]);
  });
});

test('the saved login is one 0600 file per repo in a 0700 folder, and a missing or damaged one is none', () => {
  const { env, state } = setup();
  const login = { cookies: [cookie('sid', 'localhost')], origins: [storage('http://localhost:5173')] };
  const file = join(state.fx.sb.home, 'cache', 'sessions', 'example-frontend.json');
  expect(readSavedSession(env, 'example-frontend')).toBeUndefined();

  saveSession(env, 'example-frontend', login);

  expect(readSavedSession(env, 'example-frontend')).toEqual(login);
  expect(readSavedSession(env, 'example-other')).toBeUndefined();
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(statSync(join(file, '..')).mode & 0o777).toBe(0o700);
  for (const damaged of ['{"cookies":[', '{"cookies":[{"name":"sid"}],"origins":[]}']) {
    writeFileSync(file, damaged);
    expect(readSavedSession(env, 'example-frontend')).toBeUndefined();
  }
});

describe('stopping a run that waits for a login', () => {
  test('kill stops the dev server and the window, keeps needs_human and removes the profiles of this run only', async () => {
    const { state, spawner, chrome, openRows, stop } = await waiting();
    const outside = makeTempHome();
    writeFileSync(join(outside, 'kept.txt'), '');
    symlinkSync(outside, join(chrome, 'run-1', 'login', 'link'));
    mkdirSync(join(chrome, 'run-10'));

    const result = await withClock(killRun(stop), state.fx.deps);

    expect(spawner.requests.map(({ background }) => background)).toEqual([true, true]);
    expect(result).toMatchObject({ previousStatus: 'needs_human', processes: [{ pid: 1000 }, { pid: 1001 }], profileLeft: undefined });
    expect(state.status()).toBe('needs_human');
    expect(eventsOf(state.fx.reader, 'run-1', 'killed')).toEqual([]);
    expect(openRows()).toEqual([]);
    expect(existsSync(join(chrome, 'run-1'))).toBe(false);
    expect(existsSync(join(chrome, 'run-10'))).toBe(true);
    expect(existsSync(join(outside, 'kept.txt'))).toBe(true);
    // Nothing waits any more.
    await expect(killRun(stop)).rejects.toMatchObject({ code: 'illegal_transition' });
  });

  test('abandon stops both and removes the profiles too', async () => {
    const { state, chrome, openRows, stop } = await waiting();

    await withClock(abandonRun({ ...stop, reason: 'superseded' }), state.fx.deps);

    expect(state.status()).toBe('abandoned');
    expect(openRows()).toEqual([]);
    expect(existsSync(join(chrome, 'run-1'))).toBe(false);
  });

  test('a profile folder that cannot be removed does not stop the kill, and is named', async () => {
    const { state, chrome, stop } = setup();
    mkdirSync(join(chrome, '..'), { recursive: true });
    // A file in place of the folder: a removal below it fails for every user, root too.
    writeFileSync(chrome, '');

    const { profileLeft } = await killRun(stop);

    expect(state.status()).toBe('killed');
    expect(eventsOf(state.fx.reader, 'run-1', 'killed')).toHaveLength(1);
    expect(profileLeft).toBe(join(chrome, 'run-1'));
    expect(profileLeftLine(profileLeft).join()).toContain('delete it by hand');
  });
});
