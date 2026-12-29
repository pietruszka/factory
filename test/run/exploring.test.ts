import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { loadConfig } from '../../src/config/load.js';
import type { Config } from '../../src/config/schema.js';
import { openBudget } from '../../src/cost/budget.js';
import { createFakeBrowserDriver, type BrowserDriver } from '../../src/ports/browser-session.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import { createFakeUiBrowser } from '../../src/ports/ui-browser.js';
import { runExploring } from '../../src/run/exploring.js';
import type { StepRequest, StepResult, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { MINUTE_MS } from '../support/cost.js';
import { cleanupRunStateTest, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { scopeConfig } from '../support/write-scope.js';

afterEach(cleanupRunStateTest);

const HOME = 'http://127.0.0.1:5173/';
const UI = { dev_server: 'npm run dev', url: HOME, port: 5173, viewports: [], paths: ['src/**'] };
const CRITERIA = [{ ac: 1, text: 'Adding an item lists it' }, { ac: 2, text: 'The count goes up' }];

/** One reply of the model: its JSON, or what happens during the call and how it ends. */
type Reply = object | ((state: RunStateFixture) => Partial<StepResult>);
const seen = (...acs: number[]) => ({ actions: [], verdicts: acs.map((ac) => ({ ac, verdict: 'seen', note: '' })) });
const click = (ref: string) => ({ actions: [{ action: 'click', ref }], verdicts: [] });

/** A run whose review approved a change of `src/app.ts`, and an explorer whose model gives `replies` in order. */
function arrange(options: { replies?: Reply[]; config?: Partial<Config>; pages?: BrowserDriver; takenPorts?: number[]; minutes?: number } = {}) {
  const state = runStateFixture();
  createWorktree(state.fx.options());
  writeFileSync(join(state.worktree, 'src', 'app.ts'), 'export const app = 2;\n');
  state.arrange('reviewing');
  const tempDir = join(state.fx.sb.tmp, 'scratch');
  mkdirSync(tempDir);
  const requests: StepRequest[] = [];
  const replies = [...(options.replies ?? [])];
  const runtime: WorkerRuntime = {
    id: 'fake-worker',
    capabilities: () => ({ resume: true, readOnly: true, structuredOutput: true }),
    detectVersion: () => Promise.resolve('0'),
    start: (request) => {
      requests.push(request);
      const reply = replies.shift();
      if (reply === undefined) throw new Error('the model was called once more than scripted');
      const base: StepResult = { exitReason: 'ok', rawText: '', durationMs: 0, processes: [], usage: { inputTokens: 1000, outputTokens: 10 } };
      const result = typeof reply === 'function' ? { ...base, ...reply(state) } : { ...base, parsed: reply };
      return { events: (async function* () {})(), result: Promise.resolve(result), kill: () => Promise.resolve() };
    },
  };
  const spawner = createFakeSpawner({ open: true });
  const { config } = loadConfig({ env: state.fx.sb.env, repoPath: state.fx.repo.path });
  const rate = { inputPer1M: 100, outputPer1M: 0, cacheReadPer1M: null, cacheWritePer1M: null };
  const rateTable = { 'example-model': rate };
  const explore = () =>
    runExploring(state.run, {
      config: { ...config, rate_table: rateTable, ui: UI, ...options.config },
      model: 'example-model',
      runtime,
      ui: { spawner, browser: createFakeUiBrowser({ takenPorts: options.takenPorts }), pages: options.pages ?? createFakeBrowserDriver() },
      criteria: CRITERIA,
      writeScope: { config: scopeConfig(), tempDir },
      budget: openBudget(state.run, { rateTable, minutes: options.minutes ?? 30, expectedUsage: ['tokens'] }),
    });
  const payloads = (type: string): unknown[] =>
    state.rows('SELECT payload_json FROM events WHERE type = ? ORDER BY id', type).map((row) => JSON.parse(String(row.payload_json)));
  return {
    state,
    requests,
    spawner,
    explore,
    payloads,
    rows: () => state.rows("SELECT item, ok, note FROM check_rows WHERE gate = 'explorer' ORDER BY id"),
    attempts: () => state.rows("SELECT attempt, exit_reason FROM steps WHERE step = 'explore-1' ORDER BY attempt"),
    /** Processes that nobody stopped: a pid without a kill, or an open row. */
    leftOver: () => [
      ...spawner.requests.map((_, index) => 1000 + index).filter((pid) => !spawner.kills.some((kill) => kill.pid === pid)),
      ...state.rows('SELECT pid FROM processes WHERE ended_at IS NULL'),
    ],
  };
}

const LIMIT = { verdict: 'not seen', note: 'limit reached' };

describe('the explorer', () => {
  test('runs the actions of the model, shows it the result and stores one verdict per criterion', async () => {
    const pages = createFakeBrowserDriver({
      links: { e2: `${HOME}list` },
      snapshots: { [HOME]: '- button "Add" [ref=e2]', [`${HOME}list`]: '- text: 1 item' },
    });
    const box = arrange({
      pages,
      replies: [
        { actions: [{ action: 'type', ref: 'e3', text: 'milk' }, { action: 'click', ref: 'e2' }, { action: 'click', ref: '#bad' }, { action: 'click', ref: 'e9' }], verdicts: [] },
        { actions: [], verdicts: [{ ac: 1, verdict: 'seen', note: 'milk  is\nlisted' }] },
        { actions: [], verdicts: [{ ac: 2, verdict: 'broken', note: 'stays at 0' }] },
      ],
    });

    await box.explore();

    expect(pages.actions).toEqual([`goto ${HOME}`, 'type e3 milk', 'click e2']);
    const [first, second, third] = box.requests.map(({ prompt }) => prompt);
    expect(first).toContain('ac-1: Adding an item lists it\nac-2: The count goes up');
    expect(first).toContain('- button "Add" [ref=e2]');
    expect(second).toContain('type "milk" into e3: done\nclick e2: done\nclick #bad: Clicking #bad failed: "#bad" is not a ref.\n');
    expect(second).toContain('- text: 1 item');
    expect(third).not.toContain('ac-1:');
    expect(box.requests[0]).toMatchObject({ stepId: 'explore-1', role: 'explorer', model: 'example-model', readOnly: true, cwd: box.state.worktree });
    expect(box.payloads('explorer')).toEqual([
      { verdicts: [{ ac: 1, verdict: 'seen', note: 'milk is listed' }, { ac: 2, verdict: 'broken', note: 'stays at 0' }] },
    ]);
    expect(box.rows()).toEqual([
      { item: 'ac-1', ok: 1, note: 'seen: milk is listed' },
      { item: 'ac-2', ok: 0, note: 'broken: stays at 0' },
    ]);
    expect(box.state.status()).toBe('reviewing');
    expect(box.leftOver()).toEqual([]);
    const dir = join(box.state.runFolder, 'runs', 'run-1', 'explore');
    expect([dir, ...readdirSync(dir).sort().map((file) => join(dir, file))].map((path) => (statSync(path).mode & 0o777).toString(8))).toEqual(['700', '600', '600']);
    // Three calls of 1000 tokens at $100 per million, as one usage event.
    expect(box.state.rows('SELECT step, attempt, input_tokens, cost_usd FROM events WHERE cost_usd IS NOT NULL')).toEqual([
      { step: 'explore-1', attempt: 1, input_tokens: 3000, cost_usd: expect.closeTo(0.3, 6) },
    ]);
  });

  test('a page that does not load is left for the start page, and the check goes on', async () => {
    const box = arrange({
      pages: createFakeBrowserDriver({ links: { e2: `${HOME}dead` }, down: [`${HOME}dead`], snapshots: { [HOME]: '- text: start page' } }),
      replies: [click('e2'), seen(1, 2)],
    });

    await box.explore();

    expect(box.requests[1]?.prompt).toContain('click e2: The browser failed: the page did not load.');
    expect(box.requests[1]?.prompt).toContain('- text: start page');
    expect(box.attempts()).toEqual([{ attempt: 1, exit_reason: 'ok' }]);
  });

  test('an app that sends the browser to a sign-in address tells the model so, and the criteria are not checkable', async () => {
    const note = 'login required';
    const box = arrange({
      pages: createFakeBrowserDriver({ redirects: { [HOME]: 'https://login.example.test/start?code=1' } }),
      replies: [{ actions: [], verdicts: [1, 2].map((ac) => ({ ac, verdict: 'not checkable', note })) }],
    });

    await box.explore();

    expect(box.requests[0]?.prompt).toContain('Navigation to https://login.example.test/start is outside http://127.0.0.1:5173 and was refused.');
    expect(box.requests[0]?.prompt).toContain('"not checkable" with the note "login required"');
    expect(box.rows()).toEqual(['ac-1', 'ac-2'].map((item) => ({ item, ok: 0, note: `not checkable: ${note}` })));
  });

  test.each([
    ['rounds', { rounds: 2 }, [seen(1), click('e1')]],
    ['dollars', { usd: 0.2 }, [seen(1), click('e1')]],
    [
      'minutes, which cut the call',
      { minutes: 1 },
      [
        seen(1),
        (state: RunStateFixture) => {
          state.fx.deps.advance(MINUTE_MS);
          return { exitReason: 'timeout' as const, usage: undefined };
        },
      ],
    ],
  ])('a limit on %s gives the criteria left "not seen" and the run goes on', async (_name, explorer, replies) => {
    const box = arrange({ config: { explorer }, replies });

    await box.explore();

    expect(box.requests).toHaveLength(2);
    expect(box.payloads('explorer')).toEqual([{ verdicts: [{ ac: 1, verdict: 'seen', note: '' }, { ac: 2, ...LIMIT }] }]);
    expect(box.attempts()).toEqual([{ attempt: 1, exit_reason: 'ok' }]);
    expect(box.leftOver()).toEqual([]);
  });

  test('the wall-clock cap of the run stops the run', async () => {
    const box = arrange({
      minutes: 2,
      replies: [
        (state) => {
          state.fx.deps.advance(2 * MINUTE_MS);
          return { exitReason: 'timeout' };
        },
      ],
    });

    await expect(box.explore()).rejects.toMatchObject({ code: 'explore_stopped' });

    expect(box.requests[0]?.timeoutMs).toBe(2 * MINUTE_MS);
    expect(box.state.status()).toBe('timeout');
    expect(box.attempts()).toEqual([{ attempt: 1, exit_reason: 'timeout' }]);
    expect(box.payloads('run_stop')).toMatchObject([{ next: expect.stringContaining('factory resume FE-123 --minutes +15') }]);
    expect(box.payloads('explorer')).toEqual([]);
  });

  test.each([
    ['not JSON', () => ({ exitReason: 'malformed' as const, parseError: 'no JSON' }), 'no JSON'],
    ['nothing to do', { actions: [], verdicts: [] }, 'it has no action and no verdict'],
    ['an unknown criterion', seen(3), 'ac 3 is not open, or has two verdicts'],
    ['a criterion that already has a verdict', seen(1), 'ac 1 is not open, or has two verdicts'],
    ['two verdicts for one criterion', seen(2, 2), 'ac 2 is not open, or has two verdicts'],
  ])('a reply with %s is retried once with the reason, and earlier verdicts are kept', async (_name, bad, reason) => {
    const box = arrange({ replies: [seen(1), bad, seen(2)] });

    await box.explore();

    expect(box.attempts()).toEqual([{ attempt: 1, exit_reason: 'malformed' }, { attempt: 2, exit_reason: 'ok' }]);
    expect(box.requests[2]?.prompt).toContain(`Your previous reply could not be used: ${reason}.`);
    expect(box.requests[2]?.prompt).not.toContain('ac-1:');
    expect(box.rows()).toEqual([{ item: 'ac-1', ok: 1, note: 'seen' }, { item: 'ac-2', ok: 1, note: 'seen' }]);
    expect(box.leftOver()).toEqual([]);
  });

  test('a browser that crashes once is started again, and the model is not told that its reply was bad', async () => {
    const pages = createFakeBrowserDriver();
    let starts = 0;
    const flaky: BrowserDriver = {
      ...pages,
      connect: async (options) => {
        const page = await pages.connect(options);
        starts += 1;
        return starts > 1 ? page : { ...page, snapshot: () => Promise.reject(new Error('Target closed')) };
      },
    };
    const box = arrange({ pages: flaky, replies: [seen(1, 2)] });

    await box.explore();

    expect(box.attempts()).toEqual([{ attempt: 1, exit_reason: 'malformed' }, { attempt: 2, exit_reason: 'ok' }]);
    expect(box.requests[0]?.prompt).not.toContain('previous reply');
    expect(box.leftOver()).toEqual([]);
  });

  test.each([
    ['a taken port', { takenPorts: [5173] }, 'Port 5173 (ui.port) is already taken, so the dev server was not started.'],
    ['a browser that does not start', { pages: createFakeBrowserDriver({ failConnect: true }) }, 'The browser did not start: no DevTools port'],
    ['a reply that cannot be read', { replies: [{}, {}] }, "The model's reply could not be used: it does not match the reply format."],
  ])('%s twice stops the run needs_human, and the next action names factory resume', async (_name, options, problem) => {
    const box = arrange(options);

    const next = `${problem} Fix the cause, then run factory resume FE-123.`;
    await expect(box.explore()).rejects.toMatchObject({
      code: 'explore_stopped',
      message: `The explore-1 step for FE-123 stopped as needs_human. ${problem}`,
      next,
      nextCommand: 'factory resume FE-123',
    });

    expect(box.state.status()).toBe('needs_human');
    expect(box.attempts()).toEqual([{ attempt: 1, exit_reason: 'malformed' }, { attempt: 2, exit_reason: 'schema_invalid' }]);
    expect(box.payloads('run_stop')).toEqual([{ next }]);
    expect(box.payloads('explorer')).toEqual([]);
    expect(box.leftOver()).toEqual([]);
  });

  test('a file that changes in the worktree is a write-scope breach', async () => {
    const box = arrange({
      replies: [
        (state) => {
          writeFileSync(join(state.worktree, 'src', 'app.ts'), 'edited\n');
          return { parsed: seen(1, 2) };
        },
      ],
    });

    await expect(box.explore()).rejects.toMatchObject({ code: 'explore_breach', exitCode: 3 });

    expect(box.state.status()).toBe('breach');
    expect(box.payloads('write_scope')).toMatchObject([{ restored: ['src/app.ts'] }]);
  });

  test('factory kill during a model call starts nothing more and leaves no process', async () => {
    const box = arrange({
      replies: [
        (state) => {
          state.run.transition('killed');
          return { parsed: click('e1') };
        },
      ],
    });

    await expect(box.explore()).rejects.toMatchObject({ code: 'explore_stopped' });

    expect(box.state.status()).toBe('killed');
    expect(box.requests).toHaveLength(1);
    expect(box.leftOver()).toEqual([]);
  });

  test('a runtime that throws leaves no process', async () => {
    const box = arrange({ replies: [] });

    await expect(box.explore()).rejects.toThrow('the model was called once more than scripted');

    expect(box.state.status()).toBe('needs_human');
    expect(box.leftOver()).toEqual([]);
  });

  test.each([
    ['no ui block', undefined, 'The repo config has no ui block.'],
    ['no matching path and no mockup', { ...UI, paths: ['web/**'] }, 'The run has no mockup and no changed file matches ui.paths.'],
  ])('a run with %s is skipped, and the reason is stored', async (_name, ui, skipped) => {
    const box = arrange({ config: { ui } });

    await box.explore();

    expect(box.payloads('explorer')).toEqual([{ verdicts: [], skipped }]);
    expect(box.rows()).toEqual([]);
    expect([box.spawner.requests, box.requests, box.attempts()]).toEqual([[], [], []]);
    expect(box.state.status()).toBe('reviewing');
  });
});
