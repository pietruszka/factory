import { appendFileSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { createFakeBrowserDriver, type BrowserDriver } from '../../src/ports/browser-session.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { readSavedSession, saveSession } from '../../src/ports/saved-session.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import { createFakeUiBrowser, type UiBrowser } from '../../src/ports/ui-browser.js';
import { parseEnvelope } from '../support/cli-harness.js';
import { MINUTE_MS } from '../support/cost.js';
import { savedProgress, scriptedModel, seen, type ModelReply } from '../support/explorer.js';
import { pointEnvAt, resumeCli, stoppedRun } from '../support/resume.js';
import { cleanupRunStateTest, injectApproval, putFile, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { git } from '../support/work-repo.js';

beforeEach(() => {
  vi.stubEnv('HOME', process.env.HOME);
  vi.stubEnv('FACTORY_HOME', process.env.FACTORY_HOME);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await cleanupRunStateTest();
});

const CHECKS = "ac_checks:\n  - ac: 1\n    manual: 'by hand'\n  - ac: 2\n    manual: 'by hand'\n";
const PLAN = `---\nallowed_paths:\n  - src/**\ndeny_paths: []\n${CHECKS}open_questions: []\n---\n\n# Plan\n\nExample plan.\n`;
const UI = 'ui:\n  dev_server: npm run dev\n  url: http://127.0.0.1:5173\n  port: 5173\n  viewports: []\n  paths: [src/**]\n';
const SKIPPED = { verdict: 'not checkable', note: 'skipped by --skip-explorer' };
const APPROVED = { verdict: 'approve', outcome: 'approve', problems: [] } as const;

/** A run of a UI change with two criteria that was killed in `left`. */
function arrange(left: 'verifying' | 'reviewing' = 'verifying') {
  const state = runStateFixture({ run: { cap_usd_effective: 5 } });
  pointEnvAt(state);
  stoppedRun(state, { left, stop: 'killed', steps: [{ step: 'build', status: 'done' }] });
  const folder = join(state.runFolder, 'runs', 'run-1');
  putFile(folder, 'plan.md', PLAN);
  putFile(folder, 'context/pack.json', '{"criteria":[{"ac":1,"text":"An item is listed"},{"ac":2,"text":"The count goes up"}],"protected_globs":[]}\n');
  injectApproval(state);
  putFile(folder, 'evidence/diff.patch', 'diff\n');
  putFile(state.worktree, 'src/app.ts', 'export const app = 2;\n');
  appendFileSync(join(state.fx.sb.home, 'repos', 'example-frontend.yaml'), UI);

  const spawner = createFakeSpawner({ open: true });
  return {
    state,
    folder,
    repoConfig: join(state.fx.sb.home, 'repos', 'example-frontend.yaml'),
    spawner,
    /** The processes of the run that nobody stopped. */
    open: () => state.rows('SELECT pid FROM processes WHERE ended_at IS NULL').map(({ pid }) => Number(pid)),
    /** `factory resume FE-123 <args>` with an explorer whose model gives `replies`. */
    resume: async (args: string[], replies: ModelReply[], pages: BrowserDriver = createFakeBrowserDriver(), browser: UiBrowser = createFakeUiBrowser()) => {
      const model = scriptedModel(state, replies, { costUsd: 0.1 });
      const before = spawner.requests.length;
      const ui = { spawner, browser, pages };
      const run = await resumeCli(state, ['FE-123', ...args, '--json'], model, { ui, spawner, processTable: createFakeProcessTable() });
      return { exitCode: run.exitCode, envelope: parseEnvelope(run), prompts: model.promptFiles.map((path) => readFileSync(path, 'utf8')), started: spawner.requests.length - before };
    },
    steps: () => JSON.parse(readFileSync(join(folder, 'explore', 'steps.json'), 'utf8')) as { actions: unknown[]; verdicts: unknown[] },
    reviews: () => state.rows("SELECT attempt FROM steps WHERE step LIKE 'review-%'").length,
    events: () => state.rows("SELECT payload_json FROM events WHERE type = 'explorer' ORDER BY id").map((row) => JSON.parse(String(row.payload_json)) as { verdicts: unknown[]; evidence: string[] }),
  };
}

/** A run whose review approved, and whose explorer saw criterion 1 and then failed twice. */
async function stoppedInExplorer() {
  const box = arrange();
  expect((await box.resume([], [seen(1), {}, {}])).envelope.errors[0]?.code).toBe('explore_stopped');
  expect(box.state.status()).toBe('needs_human');
  return box;
}

describe('factory resume after a stop in the explorer', () => {
  test('does not review again, goes on with the first open criterion and keeps the earlier evidence', async () => {
    const box = arrange();
    let onDisk: unknown;
    const first = await box.resume([], [
      { actions: [{ action: 'type', ref: 'e3', text: 'sk-example12345' }], verdicts: seen(1).verdicts },
      () => {
        onDisk = box.steps().verdicts;
        return { parsed: {} };
      },
      {},
    ]);
    expect(first.envelope.errors[0]?.next).toMatch(/run factory resume FE-123\..* run factory resume FE-123 --skip-explorer\.$/);
    expect(onDisk).toEqual(seen(1).verdicts);

    const second = await box.resume([], [seen(2)]);

    expect(second.exitCode).toBe(0);
    expect(box.state.status()).toBe('passed');
    expect(box.reviews()).toBe(1);
    expect(second.prompts).toHaveLength(1);
    expect(second.prompts[0]).toContain('ac-2: The count goes up');
    expect(second.prompts[0]).not.toContain('ac-1:');
    const recordings = ['', 'attempt-2/', 'attempt-3/'].flatMap((at) => [`explore/${at}trace.zip`, `explore/${at}video.webm`]);
    expect(box.events()).toEqual([{ verdicts: seen(1, 2).verdicts, evidence: ['explore/steps.json', ...recordings] }]);
    expect(recordings.filter((path) => !existsSync(join(box.folder, path)))).toEqual([]);
    const opened = { round: 0, action: 'navigate http://127.0.0.1:5173', result: 'done', at_ms: 0 };
    const started = '2026-01-01T10:00:00.000Z';
    const failure = "The model's reply could not be used: it does not match the reply format.";
    expect(box.steps()).toEqual({
      actions: [
        { attempt: 1, ...opened },
        { attempt: 1, round: 1, action: 'type "[REDACTED]" into e3', result: 'done', at_ms: 0 },
        { attempt: 2, ...opened },
        { attempt: 3, ...opened },
      ],
      verdicts: seen(1, 2).verdicts,
      recordings: ['', 'attempt-2/', 'attempt-3/'].map((at, index) => ({
        attempt: index + 1,
        video: `explore/${at}video.webm`,
        trace: `explore/${at}trace.zip`,
        video_started_at: started,
        no_video: null,
        failure: index === 2 ? null : failure,
      })),
      // Only the second command: it made one call.
      check: { limits: { rounds: 15, minutes: 10, usd: 1.5 }, model_calls: 1, duration_ms: 0, cost_usd: 0.1, limit_hit: null, login_url: null },
    });
    expect(statSync(join(box.folder, 'explore', 'steps.json')).mode & 0o777).toBe(0o600);
  });

  const kill = (state: RunStateFixture) => {
    state.run.transition('killed');
    return { parsed: seen(2) };
  };
  const timeout = (state: RunStateFixture) => {
    state.fx.deps.advance(30 * MINUTE_MS);
    return { exitReason: 'timeout' as const };
  };
  test.each<[string, string, string[], ModelReply[], ModelReply[]]>([
    ['a kill', 'killed', [], [seen(1), kill], []],
    ['the minute cap', 'timeout', ['--minutes', '+15'], [seen(1), timeout], [seen(2)]],
    ['the dollar cap', 'budget', ['--cap', '+$9'], [seen(1), () => ({ parsed: {}, costUsd: 6 }), seen(2)], []],
  ])('after %s the verdicts are kept, and a finished check needs no model call', async (_name, status, args, before, after) => {
    const box = arrange();
    // The minute cap must come before the explorer's own five minutes.
    appendFileSync(join(box.state.fx.sb.home, 'repos', 'example-frontend.yaml'), 'explorer:\n  minutes: 60\n  usd: 50\n');
    await box.resume([], before);
    expect(box.state.status()).toBe(status);

    const { exitCode, prompts, started } = await box.resume(args, after);

    expect(exitCode).toBe(0);
    expect(box.reviews()).toBe(1);
    expect(prompts).toHaveLength(after.length);
    expect(started > 0).toBe(after.length > 0);
    expect(box.events()).toMatchObject([{ verdicts: seen(1, 2).verdicts }]);
  });

  test('a damaged steps.json is no progress, and the review still does not run again', async () => {
    const box = await stoppedInExplorer();
    writeFileSync(join(box.folder, 'explore', 'steps.json'), '{"actions": [');

    const { exitCode, prompts } = await box.resume([], [seen(1, 2)]);

    expect(exitCode).toBe(0);
    expect(box.reviews()).toBe(1);
    expect(prompts[0]).toContain('ac-1: An item is listed');
  });

  test.each([
    ['explore', 1],
    ['review', 2],
    ['reviewing', 2],
  ])('--from %s checks every criterion again', async (from, reviews) => {
    const box = await stoppedInExplorer();

    const { exitCode, prompts } = await box.resume(['--from', from], [seen(1, 2)], createFakeBrowserDriver({ ffmpeg: false }));

    expect(exitCode).toBe(0);
    expect(box.reviews()).toBe(reviews);
    expect(prompts[0]).toContain('ac-1: An item is listed\nac-2: The count goes up');
    // This check has no video, so none is named.
    expect(box.events()).toEqual([{ verdicts: seen(1, 2).verdicts, evidence: ['explore/steps.json', 'explore/attempt-3/trace.zip'] }]);
  });

  test('a review asked for with --from that a cap stopped is still due on the next resume', async () => {
    const box = arrange();
    const lastFailure = (state: RunStateFixture) => {
      state.fx.deps.advance(60 * MINUTE_MS);
      return { parsed: {} };
    };
    await box.resume([], [seen(1), {}, lastFailure]);
    expect(box.state.status()).toBe('needs_human');
    await box.resume(['--from', 'review'], []);
    expect([box.state.status(), box.reviews()]).toEqual(['timeout', 1]);

    const { exitCode } = await box.resume(['--minutes', '+90'], [seen(1, 2)]);

    expect([exitCode, box.reviews(), box.state.status()]).toEqual([0, 2, 'passed']);
  });

  test('--skip-explorer after a crash in the explorer leaves no attempt running', async () => {
    const box = await stoppedInExplorer();
    box.state.fx.log.upsertStep({ run_id: 'run-1', step: 'explore-1', attempt: 3, role: 'explorer', model: 'example-model', status: 'running' });

    const { exitCode } = await box.resume(['--skip-explorer'], []);

    expect(exitCode).toBe(0);
    expect(box.state.rows("SELECT status, exit_reason, ended_at FROM steps WHERE step = 'explore-1' AND attempt = 3")).toEqual([
      { status: 'failed', exit_reason: 'killed', ended_at: expect.any(String) },
    ]);
  });

  test.each<[string, string[], ModelReply[], object[]]>([
    ['a resume checks the open criterion with fresh limits', [], [seen(2)], seen(1, 2).verdicts],
    ['--skip-explorer opens the draft PR without it', ['--skip-explorer'], [], [...seen(1).verdicts, { ac: 2, verdict: 'not checkable', note: 'skipped by --skip-explorer' }]],
  ])('after a limit, %s', async (_name, args, replies, verdicts) => {
    const box = arrange();
    appendFileSync(box.repoConfig, 'explorer:\n  rounds: 1\n');
    expect((await box.resume([], [seen(1)])).envelope.next_command).toBe('factory resume FE-123');
    expect(box.state.status()).toBe('needs_human');

    expect((await box.resume(args, replies)).exitCode).toBe(0);

    expect(box.state.status()).toBe('passed');
    expect(box.reviews()).toBe(1);
    expect(box.events()).toMatchObject([{ verdicts }]);
  });

  test('a retry that a limit ends before the browser opens has its own entry', async () => {
    const box = arrange();
    appendFileSync(box.repoConfig, 'explorer:\n  rounds: 1\n');

    expect((await box.resume([], [{}])).exitCode).toBe(1);

    expect(savedProgress(box.state).recordings).toMatchObject([{ attempt: 1, video: 'explore/video.webm' }, { attempt: 2, video: null, trace: null, no_video: null, failure: null }]);
  });

  test('a resume after a crash clears the times that were measured in a video that is lost', async () => {
    const box = await stoppedInExplorer();
    const file = join(box.folder, 'explore', 'steps.json');
    const progress = savedProgress(box.state);
    // What the file holds when the process dies before the browser closes.
    writeFileSync(file, JSON.stringify({ ...progress, recordings: progress.recordings.map((entry) => (entry.attempt === 2 ? { ...entry, video: null, trace: null } : entry)) }));

    await box.resume([], [seen(2)]);

    const after = savedProgress(box.state);
    expect(after.recordings[1]).toMatchObject({ video: null, video_started_at: null, no_video: 'video not saved' });
    expect(after.actions.map(({ attempt, at_ms }) => [attempt, at_ms === null])).toEqual([[1, false], [2, true], [3, false]]);
  });

  test('--skip-explorer keeps the saved verdicts, starts nothing and opens the draft PR', async () => {
    const box = await stoppedInExplorer();

    const { exitCode, started } = await box.resume(['--skip-explorer'], []);

    expect([exitCode, started, box.state.status(), box.reviews()]).toEqual([0, 0, 'passed', 1]);
    expect(box.events()).toMatchObject([{ verdicts: [...seen(1).verdicts, { ac: 2, ...SKIPPED }] }]);
    expect(box.state.rows("SELECT item, ok, note FROM check_rows WHERE gate = 'explorer' ORDER BY id")).toEqual([
      { item: 'ac-1', ok: 1, note: 'seen' },
      { item: 'ac-2', ok: 0, note: 'not checkable: skipped by --skip-explorer' },
    ]);
  });
});

test('--skip-explorer leaves what the stopped check saved, and --from explore starts without it', async () => {
  const box = await stoppedInExplorer();
  const before = savedProgress(box.state);
  await box.resume(['--skip-explorer'], []);
  expect(savedProgress(box.state)).toEqual(before);
  // One good call and two bad ones.
  expect(before.check).toMatchObject({ model_calls: 3, cost_usd: expect.closeTo(0.3, 6) });

  const again = await stoppedInExplorer();
  await again.resume(['--from', 'explore'], [seen(1, 2)]);
  const { actions, recordings, check } = savedProgress(again.state);
  expect([actions, recordings].map((list) => list.map(({ attempt }) => attempt))).toEqual([[3], [3]]);
  expect(check.model_calls).toBe(1);
});

test('--skip-explorer on a run that stopped before the review still reviews', async () => {
  const box = arrange();

  const { exitCode, started } = await box.resume(['--skip-explorer'], []);

  expect([exitCode, started, box.reviews()]).toEqual([0, 0, 1]);
  expect(box.events()).toMatchObject([{ verdicts: [1, 2].map((ac) => ({ ac, ...SKIPPED })) }]);
});

test.each([
  ['checked the app', 1],
  ['was skipped', undefined],
])('a crash after the explorer %s and before the draft PR stores no second event', async (_name, attempt) => {
  const box = arrange('reviewing');
  const { log } = box.state.fx;
  const checkpoint = { run_id: 'run-1', attempt: 1, role: 'reviewer', model: 'example-model', status: 'done' } as const;
  log.upsertStep({ ...checkpoint, step: 'review-1' });
  log.appendEvent({ run_id: 'run-1', type: 'review', status: 'ok', payload: APPROVED });
  if (attempt !== undefined) log.upsertStep({ ...checkpoint, step: 'explore-1' });
  log.appendEvent({ run_id: 'run-1', type: 'explorer', attempt, payload: { verdicts: [] } });

  const { exitCode, started } = await box.resume([], []);

  expect([exitCode, started, box.reviews()]).toEqual([0, 0, 1]);
  expect(box.events()).toHaveLength(1);
});

describe('refusals', () => {
  test.each([
    ['no review', undefined],
    ['a last review that asked for changes', { ...APPROVED, verdict: 'changes_requested', outcome: 'changes_requested' }],
  ] as const)('--from explore with %s starts nothing and names factory resume', async (_name, review) => {
    const box = arrange('reviewing');
    if (review !== undefined) {
      box.state.fx.log.appendEvent({ run_id: 'run-1', type: 'review', status: 'ok', payload: APPROVED });
      box.state.fx.log.appendEvent({ run_id: 'run-1', type: 'review', status: 'failed', payload: review });
    }

    const { exitCode, envelope } = await box.resume(['--from', 'explore'], []);

    expect(exitCode).toBe(2);
    expect(envelope.errors[0]).toMatchObject({ code: 'review_not_approved', next: expect.stringContaining('Run factory resume FE-123.') });
    expect(envelope.next_command).toBe('factory resume FE-123');
    expect(box.state.status()).toBe('killed');
  });

  test('--from explore on a run that is already opening the PR is from_behind', async () => {
    const state = runStateFixture();
    pointEnvAt(state);
    stoppedRun(state, { left: 'opening_pr', stop: 'killed' });

    const run = await resumeCli(state, ['FE-123', '--from', 'explore', '--json'], scriptedModel(state, []));

    expect(parseEnvelope(run).errors[0]?.code).toBe('from_behind');
  });

  test.each([['--from', 'explore'], ['--approve'], ['--changes', 'x']])('--skip-explorer does not combine with %s', async (...args) => {
    const box = arrange('reviewing');

    const { exitCode, envelope } = await box.resume(['--skip-explorer', ...args], []);

    expect([exitCode, envelope.errors[0]?.code]).toEqual([2, 'invalid_usage']);
    expect(box.state.status()).toBe('killed');
  });
});

describe('a page behind a login', () => {
  const HOME = 'http://127.0.0.1:5173';
  const SKIP = 'To open the draft PR without the open checks, run factory resume FE-123 --skip-explorer.';
  const LOG_IN = `Log in with a test account in the Chrome window that Factory opened and leave it open, then run factory resume FE-123. ${SKIP}`;
  const loginOf = (value: string) => ({
    cookies: [{ name: 'sid', value, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const }],
    origins: [],
  });
  /** The model gives verdicts on `acs` and says that the rest is behind a login. */
  const asks = (...acs: number[]) => ({ ...seen(...acs), login: true });
  const saved = ({ state }: ReturnType<typeof arrange>) => readSavedSession(state.fx.sb.env, 'example-frontend');

  /** A run that saw criterion 1 and waits for a login. */
  async function waiting() {
    const box = arrange();
    const first = await box.resume([], [asks(1)], createFakeBrowserDriver({ redirects: { [`${HOME}/`]: `${HOME}/login?code=secret` } }));
    return { ...box, first, profiles: join(box.state.fx.sb.home, 'cache', 'chrome', 'run-1') };
  }

  test('stops the run with both commands and both processes open, and after the login goes on at the same criterion', async () => {
    const { first, profiles, ...box } = await waiting();

    expect(first.exitCode).toBe(1);
    expect(first.envelope.errors[0]).toMatchObject({ code: 'explore_stopped', next: `The app asks for a login. ${LOG_IN}` });
    expect([box.state.status(), first.prompts.length, box.reviews()]).toEqual(['needs_human', 1, 1]);
    expect(box.state.rows("SELECT attempt, status FROM steps WHERE step = 'explore-1'")).toEqual([{ attempt: 1, status: 'done' }]);
    expect(box.steps().verdicts).toEqual(seen(1).verdicts);
    expect(box.events()).toEqual([]);
    // The dev server and Chrome of the attempt are gone. These two wait.
    const [server, login] = box.spawner.requests.slice(2);
    expect([server, login].map((request) => request?.background)).toEqual([true, true]);
    expect(login?.args.at(-1)).toBe(`${HOME}/login`);
    expect(box.open()).toEqual([1002, 1003]);

    // The wait does not count toward the 30 minutes.
    box.state.fx.deps.advance(24 * 60 * MINUTE_MS);
    const pages = createFakeBrowserDriver({ login: loginOf('zq9-cookie') });
    const second = await box.resume([], [seen(2)], pages);

    expect([second.exitCode, box.state.status(), box.reviews(), second.prompts.length]).toEqual([0, 'passed', 1, 1]);
    expect(second.prompts[0]).toContain('ac-2: The count goes up');
    expect(second.prompts[0]).not.toContain('ac-1:');
    expect(pages.sessions).toEqual([loginOf('zq9-cookie')]);
    expect(box.events()).toMatchObject([{ verdicts: seen(1, 2).verdicts }]);
    expect(box.open()).toEqual([]);
    expect(existsSync(profiles)).toBe(false);
    const { home } = box.state.fx.sb;
    const files = readdirSync(home, { recursive: true, withFileTypes: true }).filter((file) => file.isFile()).map((file) => join(file.parentPath, file.name));
    expect(files.filter((file) => readFileSync(file).includes('zq9-cookie'))).toEqual([join(home, 'cache', 'sessions', 'example-frontend.json')]);
  });

  test('saves the login page without its query and the recording up to it, and a resume adds its own attempt', async () => {
    const box = await waiting();
    const before = savedProgress(box.state);

    expect(before).toMatchObject({
      actions: [{ round: 0 }, { round: 1, action: 'ask for a login', at_ms: 0 }],
      recordings: [{ attempt: 1, video: 'explore/video.webm', trace: 'explore/trace.zip', failure: null }],
      check: { model_calls: 1, limit_hit: null, login_url: `${HOME}/login` },
    });

    await box.resume([], [seen(2)], createFakeBrowserDriver({ login: loginOf('zq9-cookie') }));

    const after = savedProgress(box.state);
    expect(after.actions.slice(0, 2)).toEqual(before.actions);
    expect(after.recordings).toMatchObject([before.recordings[0], { attempt: 2, video: 'explore/attempt-2/video.webm' }]);
    expect(after.check).toMatchObject({ model_calls: 1, login_url: null });
  });

  test('a window that is gone is opened again and nothing is saved', async () => {
    const box = await waiting();

    const { exitCode, envelope, started } = await box.resume([], [asks()]);

    expect([exitCode, started, box.open()]).toEqual([1, 4, [1006, 1007]]);
    expect(envelope.errors[0]?.next).toBe(`The app asks for a login. ${LOG_IN}`);
    expect(saved(box)).toBeUndefined();
  });

  test('a saved login is used without a stop, and one that the app refuses is named and asked for again', async () => {
    const box = arrange();
    saveSession(box.state.fx.sb.env, 'example-frontend', loginOf('old'));
    const pages = createFakeBrowserDriver();

    const { envelope } = await box.resume([], [seen(1), asks()], pages);

    expect(pages.sessions).toEqual([loginOf('old')]);
    expect(box.state.status()).toBe('needs_human');
    expect(envelope.errors[0]?.next).toMatch(/^The app asks for a login\. It did not accept the saved login: .+ Log in with a test account/);
  });

  test('a window that does not open leaves no process, and the stop still names both commands and the reason', async () => {
    const box = arrange();
    const pages = { ...createFakeBrowserDriver(), ready: () => Promise.reject(new Error('Chrome exited at once')) };

    const { envelope } = await box.resume([], [asks()], pages);

    expect([box.state.status(), box.open()]).toEqual(['needs_human', []]);
    expect(box.spawner.kills.map(({ pid }) => pid)).toEqual(expect.arrayContaining([1002, 1003]));
    expect(envelope.errors[0]?.next).toBe(
      `The app asks for a login. The login window could not be opened: The browser did not start: Chrome exited at once. Fix the cause, then run factory resume FE-123. ${SKIP}`,
    );
  });

  test('a refused resume saves nothing and leaves the window open', async () => {
    const box = await waiting();
    // The last check of all.
    renameSync(box.state.worktree, `${box.state.worktree}-away`);

    const { exitCode, envelope } = await box.resume([], [], createFakeBrowserDriver({ login: loginOf('new') }));

    expect([exitCode, envelope.errors[0]?.code]).toEqual([2, 'worktree_missing']);
    expect([box.open(), saved(box), box.state.status()]).toEqual([[1002, 1003], undefined, 'needs_human']);
  });

  test.each<[string, string[], ModelReply[], number, boolean]>([
    ['--skip-explorer', ['--skip-explorer'], [], 1, false],
    ['--from explore', ['--from', 'explore'], [seen(1, 2)], 1, true],
    ['--from review', ['--from', 'review'], [seen(1, 2)], 2, true],
  ])('%s on a waiting run leaves nothing open', async (_name, args, replies, reviews, keeps) => {
    const box = await waiting();

    const { exitCode } = await box.resume(args, replies, createFakeBrowserDriver({ login: loginOf('new') }));

    expect([exitCode, box.reviews(), box.open(), existsSync(box.profiles)]).toEqual([0, reviews, [], false]);
    expect(saved(box)).toEqual(keeps ? loginOf('new') : undefined);
  });

  test('a file that the dev server wrote during the wait does not reach the draft PR unseen, also with --skip-explorer', async () => {
    const box = await waiting();
    putFile(box.state.worktree, 'data/sessions.json', '{}');

    const { envelope, started } = await box.resume(['--skip-explorer'], []);

    expect([box.state.status(), started, box.open()]).toEqual(['needs_human', 0, []]);
    expect(envelope.errors[0]?.next).toMatch(/^Files changed while the run waited for a login: data\/sessions\.json\. .+ factory resume FE-123 --from review --skip-explorer\. /);
    expect((await box.resume([], [])).envelope.errors[0]?.code).toBe('explore_stopped');
    rmSync(join(box.state.worktree, 'data'), { recursive: true });
    expect((await box.resume([], [seen(2)])).exitCode).toBe(0);
    expect(box.reviews()).toBe(1);
  });

  test.each<[string, (box: ReturnType<typeof arrange>) => Promise<string[]>]>([
    ['the window did not open', async (box) => {
      await box.resume([], [asks()], { ...createFakeBrowserDriver(), ready: () => Promise.reject(new Error('no display')) });
      return ['--skip-explorer'];
    }],
    ['a kill came while the window opened', async (box) => {
      const ready = () => (box.state.run.transition('killed'), Promise.resolve());
      await box.resume([], [asks()], { ...createFakeBrowserDriver(), ready });
      return [];
    }],
    ['the ui block left the config', async (box) => {
      await box.resume([], [asks()]);
      writeFileSync(box.repoConfig, readFileSync(box.repoConfig, 'utf8').replace(UI, ''));
      return [];
    }],
    ['the resume goes straight to the draft PR', async (box) => {
      await box.resume([], [asks()]);
      return ['--from', 'opening_pr'];
    }],
    ['another stop came after it', async (box) => {
      await box.resume([], [asks()]);
      box.state.fx.log.appendEvent({ run_id: 'run-1', type: 'run_stop', status: 'needs_human', payload: { next: 'x' } });
      return ['--from', 'explore'];
    }],
  ])('files written during a wait are also seen when %s, and only the first ten are named', async (_name, wait) => {
    const box = arrange();
    const args = await wait(box);
    for (let file = 10; file < 22; file += 1) putFile(box.state.worktree, `data/${file}.json`, '{}');

    const { envelope } = await box.resume(args, []);

    expect([box.state.status(), box.open()]).toEqual(['needs_human', []]);
    expect(envelope.errors[0]?.next).toMatch(/data\/19\.json and 2 more\. The review has not seen them\./);
    expect(envelope.next_command).toMatch(/^factory resume FE-123 --from review/);
  });

  test('a saved tree that git removed stops the resume and names --from review', async () => {
    const box = await waiting();
    git(box.state.worktree, 'gc', '--quiet', '--prune=now');

    const { envelope } = await box.resume([], []);

    expect([box.state.status(), envelope.next_command]).toEqual(['needs_human', 'factory resume FE-123 --from review']);
    expect(envelope.errors[0]?.next).toMatch(/^Factory can no longer tell which files changed/);
  });

  test.each(['the dev server', 'the window'])('an abandon while %s starts leaves no process', async (during) => {
    const box = arrange();
    let servers = 0;
    const abandon = () => box.state.run.transition('abandoned');
    const browser = { ...createFakeUiBrowser(), answers: () => {
      servers += 1;
      if (servers === 2 && during === 'the dev server') abandon();
      return Promise.resolve(true);
    } };
    const ready = () => (during === 'the window' && abandon(), Promise.resolve());

    await box.resume([], [asks()], { ...createFakeBrowserDriver(), ready }, browser);

    expect([box.state.status(), box.open()]).toEqual(['abandoned', []]);
    expect(box.spawner.kills.map(({ pid }) => pid)).toEqual(expect.arrayContaining([1002, 1003]));
  });

  test.each<[string, (state: RunStateFixture) => object]>([
    ['budget', () => ({ costUsd: 6 })],
    ['timeout', (state) => (state.fx.deps.advance(30 * MINUTE_MS), {})],
    ['killed', (state) => (state.run.transition('killed'), {})],
  ])('a run that is %s when the model asks opens no window, and keeps its verdicts', async (status, during) => {
    const box = arrange();

    await box.resume([], [(state) => ({ parsed: asks(1), ...during(state) })]);

    expect([box.state.status(), box.open(), box.spawner.requests.length]).toEqual([status, [], 2]);
    expect(box.steps().verdicts).toEqual(seen(1).verdicts);
  });

  test('a kill while the window is being opened leaves no process and the run killed', async () => {
    const box = arrange();
    let servers = 0;
    const browser = {
      ...createFakeUiBrowser(),
      answers: () => {
        servers += 1;
        if (servers === 2) box.state.run.transition('killed');
        return Promise.resolve(true);
      },
    };

    const { envelope } = await box.resume([], [asks()], undefined, browser);

    expect([envelope.errors[0]?.code, box.state.status(), box.open()]).toEqual(['run_killed', 'killed', []]);
    expect(box.spawner.kills.map(({ pid }) => pid)).toEqual(expect.arrayContaining([1002, 1003]));
  });
});
