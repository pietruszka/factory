import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { loadConfig } from '../../src/config/load.js';
import type { Config } from '../../src/config/schema.js';
import { openBudget } from '../../src/cost/budget.js';
import { createFakeBrowserDriver, type BrowserDriver } from '../../src/ports/browser-session.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import { createFakeUiBrowser } from '../../src/ports/ui-browser.js';
import { runExploring } from '../../src/run/exploring.js';
import { requireWorktree } from '../../src/worktree/handle.js';
import { MINUTE_MS } from '../support/cost.js';
import { changedUiRun, click, HOME, savedProgress, scriptedModel, seen, UI, withPage, type ModelReply } from '../support/explorer.js';
import { cleanupRunStateTest, type RunStateFixture } from '../support/run-state.js';
import { git } from '../support/work-repo.js';
import { scopeConfig } from '../support/write-scope.js';

afterEach(cleanupRunStateTest);

const CRITERIA = [{ ac: 1, text: 'Adding an item lists it' }, { ac: 2, text: 'The count goes up' }];

/** A run whose review approved a change of `src/app.ts`, and an explorer whose model gives `replies` in order. */
function arrange(options: { replies?: ModelReply[]; config?: Partial<Config>; pages?: BrowserDriver; takenPorts?: number[]; minutes?: number; capUsd?: number; skip?: boolean } = {}) {
  const { state, tempDir } = changedUiRun(options.capUsd === undefined ? {} : { cap_usd_effective: options.capUsd });
  const { runtime, requests, promptFiles } = scriptedModel(state, options.replies ?? []);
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
      skip: options.skip,
    });
  const payloads = (type: string): unknown[] =>
    state.rows('SELECT payload_json FROM events WHERE type = ? ORDER BY id', type).map((row) => JSON.parse(String(row.payload_json)));
  return {
    state,
    requests,
    promptFiles,
    /** What the model read in call `index`. */
    prompt: (index: number) => readFileSync(promptFiles[index] ?? '', 'utf8'),
    spawner,
    explore,
    payloads,
    /** The verdicts of each `explorer` event. */
    verdicts: () => payloads('explorer').map((payload) => (payload as { verdicts: unknown }).verdicts),
    rows: () => state.rows("SELECT item, ok, note FROM check_rows WHERE gate = 'explorer' ORDER BY id"),
    attempts: () => state.rows("SELECT attempt, exit_reason FROM steps WHERE step = 'explore-1' ORDER BY attempt"),
    /** Processes that nobody stopped: a pid without a kill, or an open row. */
    leftOver: () => [
      ...spawner.requests.map((_, index) => 1000 + index).filter((pid) => !spawner.kills.some((kill) => kill.pid === pid)),
      ...state.rows('SELECT pid FROM processes WHERE ended_at IS NULL'),
    ],
  };
}

describe('the explorer', () => {
  test('runs the actions of the model, shows it the result and stores one verdict per criterion', async () => {
    const pages = createFakeBrowserDriver({
      links: { e2: `${HOME}list` },
      snapshots: { [HOME]: '- button "Add" [ref=e2]', [`${HOME}list`]: '- text: 1 item' },
    });
    const box = arrange({
      pages,
      replies: [
        { actions: [{ action: 'type', ref: 'e3', text: 'milk' }, { action: 'press', ref: 'e3', key: 'Enter' }, { action: 'click', ref: 'e2' }, { action: 'click', ref: '#bad' }, { action: 'click', ref: 'e9' }], verdicts: [] },
        { actions: [], verdicts: [{ ac: 1, verdict: 'seen', note: 'milk  is\nlisted' }] },
        { actions: [], verdicts: [{ ac: 2, verdict: 'broken', note: 'stays at 0' }] },
      ],
    });

    await box.explore();

    expect(pages.actions).toEqual([`goto ${HOME}`, 'type e3 milk', 'press e3 Enter', 'click e2']);
    const [first, second, third] = [0, 1, 2].map(box.prompt);
    expect(first).toContain('ac-1: Adding an item lists it\nac-2: The count goes up');
    expect(first).toContain('- button "Add" [ref=e2]');
    expect(second).toContain('type "milk" into e3: done\npress Enter on e3: done\nclick e2: done\nclick #bad: Clicking #bad failed: "#bad" is not a ref.\n');
    expect(second).toContain('- text: 1 item');
    expect(third).not.toContain('ac-1:');
    // An argument shows in `ps` and in processes.command, so it holds no page text and no typed text.
    expect(box.requests.map(({ prompt }) => prompt).join()).not.toMatch(/milk|button|item/);
    expect(box.promptFiles).toEqual([1, 2, 3].map((round) => join(box.state.runFolder, 'runs', 'run-1', 'prompts', `explore-1-round-${round}.md`)));
    expect(box.promptFiles.map((path) => statSync(path).mode & 0o777)).toEqual([0o600, 0o600, 0o600]);
    expect(box.requests[0]).toMatchObject({ stepId: 'explore-1', role: 'explorer', model: 'example-model', readOnly: true, cwd: box.state.worktree });
    expect(box.payloads('explorer')).toEqual([
      {
        verdicts: [{ ac: 1, verdict: 'seen', note: 'milk is listed' }, { ac: 2, verdict: 'broken', note: 'stays at 0' }],
        evidence: ['explore/steps.json', 'explore/trace.zip', 'explore/video.webm'],
      },
    ]);
    expect(box.rows()).toEqual([
      { item: 'ac-1', ok: 1, note: 'seen: milk is listed' },
      { item: 'ac-2', ok: 0, note: 'broken: stays at 0' },
    ]);
    expect(box.state.status()).toBe('reviewing');
    expect(box.leftOver()).toEqual([]);
    const dir = join(box.state.runFolder, 'runs', 'run-1', 'explore');
    expect([dir, ...readdirSync(dir).sort().map((file) => join(dir, file))].map((path) => (statSync(path).mode & 0o777).toString(8))).toEqual(['700', '600', '600', '600']);
    // Three calls of 1000 tokens at $100 per million, as one usage event.
    expect(box.state.rows('SELECT step, attempt, input_tokens, cost_usd FROM events WHERE cost_usd IS NOT NULL')).toEqual([
      { step: 'explore-1', attempt: 1, input_tokens: 3000, cost_usd: expect.closeTo(0.3, 6) },
    ]);
  });

  test('a secret that crosses the length limit of a line or of the page is cut out whole', async () => {
    const secret = 'zq9SECRETvalue0123456789';
    const box = arrange({
      pages: createFakeBrowserDriver({ snapshots: { [HOME]: `${'p'.repeat(19_990)}${secret}` } }),
      replies: [
        { actions: [{ action: 'type', ref: 'e3', text: `${'a'.repeat(280)}${secret}` }], verdicts: [{ ac: 1, verdict: 'broken', note: `${'b'.repeat(290)}${secret}` }] },
        seen(2),
      ],
    });
    box.state.fx.sb.env.MY_API_TOKEN = secret;

    await box.explore();

    expect([box.prompt(0), box.prompt(1), JSON.stringify(box.payloads('explorer')), JSON.stringify(box.rows())].filter((text) => text.includes('zq9'))).toEqual([]);
  });

  test('the model is shown the page after every action of its reply, and the refs that are still to come keep working', async () => {
    const secret = 'zq9SECRETvalue0123456789';
    const kept: unknown[] = [];
    const pages = createFakeBrowserDriver({
      links: { e2: `${HOME}open`, e3: `${HOME}done` },
      snapshots: { [HOME]: '- text: start', [`${HOME}open`]: `- button "Edit" [ref=e7]: ${secret}`, [`${HOME}done`]: '- text: nothing done [ref=e8]' },
    });
    const box = arrange({
      pages: withPage(pages, (page) => ({
        snapshot: (keep) => {
          kept.push(keep);
          return page.snapshot(keep);
        },
      })),
      replies: [
        { actions: [{ action: 'click', ref: 'e2' }, { action: 'click', ref: 'e3' }, { action: 'navigate', url: '/open' }, { action: 'click', ref: '#bad' }], verdicts: [] },
        click('e3'),
        seen(1, 2),
      ],
    });
    box.state.fx.sb.env.MY_API_TOKEN = secret;

    await box.explore();

    const [earlier, last] = box.prompt(1).split('Everything below is the page snapshot:\n');
    expect(earlier).toMatch(/The page after click e2, before the next action:\n- button "Edit": .+\nThe page after click e3, before the next action:\n- text: nothing done\nThe page after navigate \/open, before/);
    expect(last).toContain('- button "Edit" [ref=e7]');
    expect(box.prompt(1)).not.toContain('zq9');
    // The session drops what is no ref.
    expect(kept).toEqual([[], ['e3'], [], [], [], []]);
    // The pages of earlier replies stay, because a criterion can need them later.
    expect(box.prompt(2)).toContain(`The page after click e2, before the next action:\n- button "Edit"`);
    expect(box.prompt(2)).toContain('The last thing that Factory did: click e3. The page snapshot is from after that.');
  });

  test('pages that are too long together show what each action changed, and a cut one says so', async () => {
    const rows = 'p'.repeat(25_000);
    const box = arrange({
      pages: createFakeBrowserDriver({
        links: { e1: `${HOME}one`, e2: `${HOME}two` },
        snapshots: { [HOME]: `${rows}\n- text: 3 left\n- button "Edit"\n- button "Edit"`, [`${HOME}one`]: `${rows}\n- text: 2 left\n- button "Edit"`, [`${HOME}two`]: 'q'.repeat(25_000) },
      }),
      replies: [{ actions: [{ action: 'click', ref: 'e1' }, { action: 'press', ref: 'e3', key: 'Tab' }, { action: 'click', ref: 'e2' }, { action: 'press', ref: 'e3', key: 'Tab' }], verdicts: [] }, seen(1, 2)],
    });

    await box.explore();

    const [earlier = '', last = ''] = box.prompt(1).split('Everything below is the page snapshot:\n');
    expect(earlier).toContain('What click e1 changed on the page, with - for a line that went and + for one that came:\n- - text: 3 left\n- - button "Edit"\n+ - text: 2 left\nWhat press Tab on e3 changed');
    expect(earlier).toContain('came:\nnothing\n');
    expect(earlier.match(/\(The page goes on\.\)/g)).toHaveLength(2);
    expect(earlier.length).toBeLessThan(70_000);
    expect(last).toBe(`${'q'.repeat(20_000)}\n(The page goes on.)`);
  });

  test('a scenario runs block by block from the start page, and a failed block does not stop the next one', async () => {
    const named = (name: string, nth?: number) => ({ action: 'click', role: 'button', name, nth });
    const pages = createFakeBrowserDriver({
      links: { 'button "Add"': `${HOME}added`, 'button "Edit" (2)': `${HOME}edit` },
      snapshots: { [HOME]: '- text: start', [`${HOME}added`]: '- text: 1 item', [`${HOME}edit`]: '- textbox [ref=e5]' },
    });
    const box = arrange({
      pages: withPage(pages, (page) => ({
        click: (ref) => (ref === 'button "Missing"' ? Promise.reject(new Error('the page has no such element')) : page.click(ref)),
      })),
      replies: [
        { blocks: [{ title: 'Add an item', actions: [named('Add'), named('Missing'), named('Never')] }, { title: 'Edit an item', actions: [named('Edit', 2), { action: 'type', role: 'textbox', text: 'tea' }] }] },
        seen(1, 2),
      ],
    });

    await box.explore();

    expect(pages.actions).toEqual([`goto ${HOME}`, `goto ${HOME}`, 'click button "Add"', `goto ${HOME}`, 'click button "Edit" (2)', 'type textbox (only) tea']);
    const [earlier = '', last] = box.prompt(1).split('Everything below is the page snapshot:\n');
    expect(earlier).toContain('click button "Missing": Clicking button "Missing" failed: the page has no such element');
    const pageAfter = (action: string, page: string) => `The page after ${action}, before the next action:\n${page}\n`;
    const start = pageAfter(`navigate ${HOME}`, '- text: start');
    expect(earlier).toContain([start, pageAfter('click button "Add"', '- text: 1 item'), pageAfter('click button "Missing", which failed', '- text: 1 item'), start, pageAfter('click button "Edit" (2)', '- textbox')].join(''));
    expect(last).toBe('- textbox [ref=e5]');
    expect(savedProgress(box.state).actions.map(({ round, title, action }) => [round, title, action])).toEqual([
      [0, undefined, `navigate ${HOME}`],
      [1, 'Add an item', `navigate ${HOME}`],
      [1, 'Add an item', 'click button "Add"'],
      [1, 'Add an item', 'click button "Missing"'],
      [1, 'Edit an item', `navigate ${HOME}`],
      [1, 'Edit an item', 'click button "Edit" (2)'],
      [1, 'Edit an item', 'type "tea" into textbox (only)'],
    ]);
  });

  test('no more blocks run than there are open criteria, and the model is told', async () => {
    const block = (ref: string) => ({ actions: [{ action: 'click', ref }] });
    const pages = createFakeBrowserDriver();
    const box = arrange({ pages, replies: [seen(1), { ...click('e1'), blocks: [block('e2'), block('e3')] }, seen(2)] });

    await box.explore();

    expect(pages.actions).toEqual([`goto ${HOME}`, 'click e1', `goto ${HOME}`, 'click e2']);
    expect(box.prompt(2)).toContain('skip 1 of 2 blocks: there can be one per open criterion');
  });

  test.each([
    ['both a ref and a role', { action: 'click', ref: 'e1', role: 'button' }],
    ['neither a ref nor a role', { action: 'click', name: 'Add' }],
  ])('an action with %s is no valid reply', async (_name, action) => {
    const box = arrange({ replies: [{ blocks: [{ actions: [action] }], verdicts: [] }, seen(1, 2)] });

    await box.explore();

    expect(box.prompt(1)).toContain('Your previous reply could not be used: it does not match the reply format.');
  });

  test('a page that cannot be read between two actions ends the reply, and the model is told', async () => {
    const pages = createFakeBrowserDriver({ snapshots: { [HOME]: '- text: start' } });
    let reads = 0;
    const box = arrange({
      pages: withPage(pages, (page) => ({ snapshot: (keep) => ((reads += 1) === 2 ? Promise.reject(new Error('it moved')) : page.snapshot(keep)) })),
      replies: [{ actions: [{ action: 'click', ref: 'e1' }, { action: 'click', ref: 'e2' }], verdicts: [] }, seen(1, 2)],
    });

    await box.explore();

    expect(pages.actions).toEqual([`goto ${HOME}`, 'click e1']);
    expect(box.prompt(1)).toContain('click e1: done\nread the page: Reading the page failed: it moved');
  });

  test('a page that does not load is left for the start page, and the check goes on', async () => {
    const box = arrange({
      pages: createFakeBrowserDriver({ links: { e2: `${HOME}dead` }, down: [`${HOME}dead`], snapshots: { [HOME]: '- text: start page' } }),
      replies: [click('e2'), seen(1, 2)],
    });

    await box.explore();

    expect(box.prompt(1)).toContain('click e2: The browser failed: the page did not load.');
    expect(box.prompt(1)).toContain('- text: start page');
    expect(box.attempts()).toEqual([{ attempt: 1, exit_reason: 'ok' }]);
  });

  test('an app that sends the browser to a sign-in address tells the model so, and the login window opens on ui.url', async () => {
    const box = arrange({
      pages: createFakeBrowserDriver({ redirects: { [HOME]: 'https://login.example.test/start?code=1' } }),
      replies: [{ actions: [], verdicts: [], login: true }],
    });

    await expect(box.explore()).rejects.toMatchObject({ code: 'explore_stopped' });

    expect(box.prompt(0)).toContain('Navigation to https://login.example.test/start is outside http://127.0.0.1:5173 and was refused.');
    expect(box.spawner.requests.at(-1)?.args.at(-1)).toBe(HOME);
  });

  test.each([
    ['rounds', '2 model calls (explorer.rounds)', { rounds: 2 }, [seen(1), click('e1')]],
    ['dollars', '$0.20 (explorer.usd)', { usd: 0.2 }, [seen(1), click('e1')]],
    ['dollars, when one call reported no usage', '$0.10 (explorer.usd)', { usd: 0.1 }, [() => ({ parsed: seen(1), usage: undefined }), click('e1')]],
    [
      'minutes, which cut the call',
      '1 minutes (explorer.minutes)',
      { minutes: 1 },
      [
        seen(1),
        (state: RunStateFixture) => {
          state.fx.deps.advance(MINUTE_MS);
          return { exitReason: 'timeout' as const, usage: undefined };
        },
      ],
    ],
  ])('a limit on %s with a criterion open stops the run and stores no event', async (_name, limit, explorer, replies) => {
    const box = arrange({ config: { explorer }, replies });

    await expect(box.explore()).rejects.toMatchObject({ code: 'explore_stopped', nextCommand: 'factory resume FE-123' });

    expect(box.requests).toHaveLength(2);
    expect(box.state.status()).toBe('needs_human');
    expect(box.payloads('run_stop')).toMatchObject([{ next: `The explorer reached its limit of ${limit} with 1 criterion open. If that is worth the same limits once more, then run factory resume FE-123. To open the draft PR without the open checks, run factory resume FE-123 --skip-explorer.` }]);
    expect(box.verdicts()).toEqual([]);
    expect(savedProgress(box.state).verdicts).toEqual([{ ac: 1, verdict: 'seen', note: '' }]);
    expect(box.attempts()).toEqual([{ attempt: 1, exit_reason: 'ok' }]);
    expect(box.leftOver()).toEqual([]);
  });

  test('a limit that leaves less than explorer.usd under the cap of the run names a raise', async () => {
    const box = arrange({ capUsd: 0.3, config: { explorer: { rounds: 1, usd: 0.25 } }, replies: [seen(1)] });

    await expect(box.explore()).rejects.toMatchObject({ code: 'explore_stopped', nextCommand: "factory resume FE-123 --cap '+$2'" });

    expect(box.payloads('run_stop')).toMatchObject([{ next: expect.stringContaining("Only $0.20 is left under the cap. If that is worth the same limits once more, then run factory resume FE-123 --cap '+$2'. To open") }]);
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

  test('the dollar cap of the run stops the run after the explorer', async () => {
    const box = arrange({ capUsd: 0.1, replies: [seen(1, 2)] });

    await expect(box.explore()).rejects.toMatchObject({ code: 'explore_stopped' });

    expect(box.state.status()).toBe('budget');
    expect(box.payloads('run_stop')).toMatchObject([{ next: expect.stringContaining('factory resume FE-123 --cap') }]);
  });

  const slowCall = (state: RunStateFixture) => {
    state.fx.deps.advance(MINUTE_MS);
    return { parsed: click('e1') };
  };
  const cutCall = (state: RunStateFixture) => ({ ...slowCall(state), exitReason: 'timeout' as const });
  test.each<[string, 'rounds' | 'minutes' | 'usd' | null, Partial<Config['explorer']>, ModelReply[]]>([
    ['the rounds', 'rounds', { rounds: 1 }, [click('e1')]],
    ['the dollars', 'usd', { usd: 0.1 }, [click('e1')]],
    ['the minutes', 'minutes', { minutes: 1 }, [slowCall]],
    ['the minutes, which cut the call', 'minutes', { minutes: 1 }, [cutCall]],
    ['no limit, also when the last call used up the rounds', null, { rounds: 1 }, [seen(1, 2)]],
  ])('saves the limits that were used and that the check stopped at %s', async (_name, limit, explorer, replies) => {
    const box = arrange({ config: { explorer }, replies });

    if (limit === null) await box.explore();
    else await expect(box.explore()).rejects.toMatchObject({ code: 'explore_stopped' });

    expect(savedProgress(box.state).check).toMatchObject({ limit_hit: limit, limits: { rounds: 15, minutes: 10, usd: 1.5, ...explorer }, model_calls: 1 });
  });

  test('every action is saved with the time from the start of the video to its start, also when it failed', async () => {
    const fake = createFakeBrowserDriver({ links: { e9: `${HOME}dead` }, down: [`${HOME}dead`] });
    const slowStart: BrowserDriver = {
      ...fake,
      connect: (options) => {
        // The dev server and Chrome took 5 s, which is not part of the video.
        box.state.fx.deps.advance(5000);
        return fake.connect(options);
      },
    };
    const pages = withPage(slowStart, (page) => {
      const { deps } = box.state.fx;
      deps.advance(3000);
      return {
        click: async (ref: string) => {
          deps.advance(250.6);
          await page.click(ref);
        },
      };
    });
    const box = arrange({
      pages,
      replies: [
        (state) => {
          state.fx.deps.advance(5000);
          return { parsed: { actions: [{ action: 'click', ref: 'e1' }, { action: 'click', ref: 'e9' }], verdicts: [] } };
        },
        seen(1, 2),
      ],
    });

    await box.explore();

    const { actions, recordings, check } = savedProgress(box.state);
    expect(actions.map(({ round, action, at_ms }) => [round, action, at_ms])).toEqual([
      [0, `navigate ${HOME}`, 3000],
      [1, 'click e1', 8000],
      [1, 'click e9', 8251],
      [1, 'read the page', 8501],
      [1, 'read the page', 8501],
      [1, `navigate ${HOME}`, 8501],
    ]);
    expect(actions[2]?.result).toContain('the page did not load');
    expect(recordings).toEqual([{ attempt: 1, video: 'explore/video.webm', trace: 'explore/trace.zip', video_started_at: '2026-01-01T10:00:05.000Z', no_video: null, failure: null }]);
    expect(check).toMatchObject({ model_calls: 2, duration_ms: expect.closeTo(13_501.2, 3), cost_usd: expect.closeTo(0.2, 6), limit_hit: null });
  });

  test('a second attempt has its own recording and counts from its own video, and the first keeps its failure', async () => {
    const pages = withPage(createFakeBrowserDriver(), () => {
      box.state.fx.deps.advance(2000);
      return {};
    });
    const box = arrange({ pages, replies: [{}, click('e1'), seen(1, 2)] });

    await box.explore();

    const { actions, recordings } = savedProgress(box.state);
    expect(actions.map(({ attempt, round, at_ms }) => [attempt, round, at_ms])).toEqual([[1, 0, 2000], [2, 0, 2000], [2, 1, 2000]]);
    expect(recordings).toMatchObject([
      { attempt: 1, video: 'explore/video.webm', trace: 'explore/trace.zip', video_started_at: '2026-01-01T10:00:00.000Z', failure: expect.stringContaining('does not match the reply format') },
      { attempt: 2, video: 'explore/attempt-2/video.webm', trace: 'explore/attempt-2/trace.zip', video_started_at: '2026-01-01T10:00:02.000Z', failure: null },
    ]);
  });

  test('an action is saved with the element behind its ref, redacted', async () => {
    const snapshot = [
      '- list [ref=e1]:',
      '  - checkbox "milk" [checked] [ref=e2]',
      '  - \'button "Say \\"[ref=e9]\\": now" [ref=e3]\': x',
      '  - textbox [ref=e4]: ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      '  - generic [ref=e5] [cursor=pointer]: Row',
      '  - button "ghp_abcdefghijklmnopqrstuvwxyz0123456789" [ref=e6]',
    ].join('\n');
    const refs = ['e2', 'e3', 'e4', 'e5', 'e6', 'e8'];
    const box = arrange({
      pages: createFakeBrowserDriver({ snapshots: { [HOME]: snapshot } }),
      replies: [{ actions: refs.map((ref) => ({ action: 'click', ref })), verdicts: [] }, seen(1, 2)],
    });

    await box.explore();

    expect(savedProgress(box.state).actions.map(({ target }) => target)).toEqual([
      undefined, 'checkbox "milk"', 'button "Say \\"[ref=e9]\\": now"', 'textbox', undefined, 'button "[REDACTED]"', undefined,
    ]);
  });

  test('the title of a reply is saved with the actions of its round only, redacted and cut, and a bad one costs no call', async () => {
    const long = `Open ghp_abcdefghijklmnopqrstuvwxyz0123456789 ${'x'.repeat(100)}`;
    const box = arrange({ pages: createFakeBrowserDriver(), replies: [{ ...click('e1'), title: long }, click('e2'), { ...click('e3'), title: 7 }, seen(1, 2)] });

    await box.explore();

    expect(savedProgress(box.state).actions.map(({ round, title }) => [round, title])).toEqual([
      [0, undefined], [1, `Open [REDACTED] ${'x'.repeat(64)}`], [2, undefined], [3, undefined],
    ]);
  });

  test.each([
    ['ffmpeg not installed', { ffmpeg: false }],
    ['video not saved', { writesVideo: false }],
  ])('"%s" is saved as the reason, and no action has a time in a video', async (reason, options) => {
    const box = arrange({ pages: createFakeBrowserDriver(options), replies: [seen(1, 2)] });

    await box.explore();

    const { actions, recordings } = savedProgress(box.state);
    expect(actions.map(({ at_ms }) => at_ms)).toEqual([null]);
    expect(recordings).toEqual([{ attempt: 1, video: null, trace: 'explore/trace.zip', video_started_at: null, no_video: reason, failure: null }]);
  });

  test('the attempt is on disk while its first call runs, and a cost that nobody reported is null', async () => {
    let during: ReturnType<typeof savedProgress> | undefined;
    const box = arrange({
      replies: [
        (state) => {
          during = savedProgress(state);
          return { parsed: seen(1, 2), usage: undefined };
        },
      ],
    });

    await expect(box.explore()).rejects.toMatchObject({ code: 'explore_stopped' });

    expect(during).toMatchObject({ recordings: [{ attempt: 1, video: null, video_started_at: '2026-01-01T10:00:00.000Z', no_video: null }], check: { model_calls: 0, cost_usd: 0 } });
    expect(savedProgress(box.state).check).toMatchObject({ model_calls: 1, cost_usd: null });
  });

  test('an attempt that failed before the browser opened is saved with its redacted reason', async () => {
    const secret = 'zq9SECRETvalue0123456789';
    const box = arrange({
      pages: { ...createFakeBrowserDriver(), connect: () => Promise.reject(new Error(`refused ${'x'.repeat(230)}${secret}`)) },
    });
    box.state.fx.sb.env.MY_API_TOKEN = secret;

    await expect(box.explore()).rejects.toMatchObject({ code: 'explore_stopped' });

    const { recordings } = savedProgress(box.state);
    expect(recordings).toEqual([1, 2].map((attempt) => ({ attempt, video: null, trace: null, video_started_at: null, no_video: null, failure: expect.stringContaining('The browser did not start: refused') })));
    expect(JSON.stringify(recordings)).not.toContain('zq9');
  });

  test('a NUL in typed text, a note or the page does not stop the step', async () => {
    const box = arrange({
      pages: createFakeBrowserDriver({ snapshots: { [HOME]: '- text: a\0b' } }),
      replies: [
        { actions: [{ action: 'type', ref: 'e1', text: 'mi\0lk' }], verdicts: [{ ac: 1, verdict: 'seen', note: 'li\0sted' }] },
        seen(2),
      ],
    });

    await box.explore();

    expect(box.prompt(1)).not.toContain('\0');
    expect(box.rows()).toEqual([{ item: 'ac-1', ok: 1, note: 'seen: li sted' }, { item: 'ac-2', ok: 1, note: 'seen' }]);
    expect(box.attempts()).toEqual([{ attempt: 1, exit_reason: 'ok' }]);
  });

  test('a first attempt that failed and used all the minutes is a failure, not a reached limit', async () => {
    const box = arrange({
      pages: {
        ...createFakeBrowserDriver(),
        connect: () => {
          box.state.fx.deps.advance(5 * MINUTE_MS);
          return Promise.reject(new Error('no DevTools port'));
        },
      },
    });

    await expect(box.explore()).rejects.toMatchObject({ code: 'explore_stopped', message: expect.stringContaining('The browser did not start: no DevTools port') });

    expect(box.state.status()).toBe('needs_human');
    expect(box.attempts()).toEqual([{ attempt: 1, exit_reason: 'malformed' }, { attempt: 2, exit_reason: 'schema_invalid' }]);
    expect(box.payloads('explorer')).toEqual([]);
  });

  test('a run resumed after a commit in the worktree still finds the changed files', async () => {
    const box = arrange({ replies: [seen(1, 2)] });
    const { context } = box.state;
    const worktree = requireWorktree(context, 'run-1', 'FE-123');
    git(box.state.worktree, 'commit', '-qam', 'work');
    context.log.updateRunBaseCommit('run-1', worktree.head('FE-123'));

    await box.explore();

    expect(box.verdicts()).toEqual([[1, 2].map((ac) => ({ ac, verdict: 'seen', note: '' }))]);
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
    expect(box.prompt(2)).toContain(`Your previous reply could not be used: ${reason}.`);
    expect(box.prompt(2)).not.toContain('ac-1:');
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
    expect(box.prompt(0)).not.toContain('previous reply');
    expect(box.promptFiles).toEqual([expect.stringMatching(/explore-1-2-round-1\.md$/)]);
    const saved = (name: string) => readFileSync(join(box.state.runFolder, 'runs', 'run-1', 'prompts', name), 'utf8');
    expect(saved('explore-1.md')).toContain('explore-1-round-<n>.md');
    expect(saved('explore-1-2.md')).toBe(saved('explore-1.md'));
    expect(box.leftOver()).toEqual([]);
  });

  test.each([
    ['a taken port', { takenPorts: [5173] }, 'Port 5173 (ui.port) is already taken, so the dev server was not started.'],
    ['a browser that does not start', { pages: createFakeBrowserDriver({ failConnect: true }) }, 'The browser did not start: no DevTools port'],
    ['a reply that cannot be read', { replies: [{}, {}] }, "The model's reply could not be used: it does not match the reply format."],
  ])('%s twice stops the run needs_human, and the next action names factory resume and --skip-explorer', async (_name, options, problem) => {
    const box = arrange(options);

    const next = `${problem} Fix the cause, then run factory resume FE-123. To open the draft PR without the open checks, run factory resume FE-123 --skip-explorer.`;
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
  ])('a run with %s is skipped, and the reason is stored, also with --skip-explorer', async (name, ui, skipped) => {
    const box = arrange({ config: { ui }, skip: name === 'no ui block' });

    await box.explore();

    expect(box.payloads('explorer')).toEqual([{ verdicts: [], skipped }]);
    expect(box.rows()).toEqual([]);
    expect([box.spawner.requests, box.requests, box.attempts()]).toEqual([[], [], []]);
    expect(box.state.status()).toBe('reviewing');
  });
});
