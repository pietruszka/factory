import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createFakeBrowserDriver } from '../../src/ports/browser-session.js';
import { createFakeSpawner, type FakeSpawner } from '../../src/ports/spawner.js';
import { createFakeUiBrowser, type UiBrowser } from '../../src/ports/ui-browser.js';
import { FactoryError } from '../../src/platform/errors.js';
import { captureUi } from '../../src/verify/ui-capture.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { cleanupTempHomes, makeTempHome } from '../support/temp-home.js';

afterEach(cleanupTempHomes);

function capture(spawner: FakeSpawner, browser: UiBrowser, deps = createFakeDeps()) {
  const ended: number[] = [];
  const dir = makeTempHome();
  const done = captureUi({
    deps,
    log: { appendProcess: () => ({ id: 7 }), endProcess: (id: number) => void ended.push(id) } as never,
    runId: 'run-1',
    stepId: 'verify-1',
    ui: { dev_server: 'npm run dev', url: 'http://127.0.0.1:5173', port: 5173, viewports: [] },
    cwd: dir,
    size: { width: 390, height: 844 },
    path: join(dir, 'verify', 'ui.png'),
    ports: { spawner, browser, pages: createFakeBrowserDriver() },
  });
  return { done, ended };
}

describe('captureUi', () => {
  test('a failed screenshot still stops the dev server', async () => {
    const spawner = createFakeSpawner({ open: true });
    const failure = new FactoryError({ code: 'ui_capture_failed', message: 'no Chrome', where: 'ui', next: 'x', exitCode: 1 });

    const { done, ended } = capture(spawner, createFakeUiBrowser({ failure }));

    await expect(done).rejects.toThrow('no Chrome');
    expect(spawner.kills).toEqual([{ pid: 1000, startTime: 'start of 1000' }]);
    expect(ended).toEqual([7]);
  });

  test('a server that exits before the url answers is reported with its exit code', async () => {
    const spawner = createFakeSpawner({ reply: () => ({ code: 3 }) });
    const deps = createFakeDeps();
    const browser = { ...createFakeUiBrowser(), answers: () => Promise.resolve(false) };
    deps.sleep = () => Promise.resolve();

    const { done } = capture(spawner, browser, deps);

    await expect(done).rejects.toThrow('ui.dev_server exited with 3 before http://127.0.0.1:5173 answered.');
  });

  test('a url that never answers gives up after 60 seconds and stops the server', async () => {
    const spawner = createFakeSpawner({ open: true });
    const deps = createFakeDeps();
    deps.sleep = (ms) => {
      deps.advance(ms);
      return Promise.resolve();
    };

    const { done } = capture(spawner, createFakeUiBrowser({ answers: false }), deps);

    await expect(done).rejects.toThrow('http://127.0.0.1:5173 did not answer within 60 seconds on port 5173.');
    expect(deps.now()).toBe(60_000);
    expect(spawner.kills).toEqual([{ pid: 1000, startTime: 'start of 1000' }]);
  });
});
