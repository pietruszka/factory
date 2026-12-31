import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect.js';
import { loadConfig } from '../../src/config/load.js';
import type { Config } from '../../src/config/schema.js';
import { openBudget } from '../../src/cost/budget.js';
import { openEventLogReadOnly } from '../../src/event-log/open.js';
import { readConversation } from '../../src/inspect/conversation.js';
import { readExplorer } from '../../src/inspect/explorer.js';
import { readRun } from '../../src/inspect/read.js';
import { createFakeBrowserDriver, type BrowserDriver } from '../../src/ports/browser-session.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import { createFakeUiBrowser } from '../../src/ports/ui-browser.js';
import { runExploring } from '../../src/run/exploring.js';
import { runCapture } from '../support/cli-harness.js';
import { changedUiRun, click, HOME, savedProgress, scriptedModel, seen, UI, type ModelReply } from '../support/explorer.js';
import { pointEnvAt } from '../support/resume.js';
import { cleanupRunStateTest, putFile } from '../support/run-state.js';
import { scopeConfig } from '../support/write-scope.js';

beforeEach(() => {
  vi.stubEnv('HOME', process.env.HOME);
  vi.stubEnv('FACTORY_HOME', process.env.FACTORY_HOME);
});
afterEach(async () => {
  await Promise.all(openInspectServers.splice(0).map((server) => new Promise((done) => server.close(done))));
  vi.unstubAllEnvs();
  await cleanupRunStateTest();
});

const CRITERIA = [{ ac: 1, text: 'Adding an item lists it' }, { ac: 2, text: 'The count goes up' }];
const PLAN = "---\nallowed_paths:\n  - src/**\ndeny_paths: []\nac_checks:\n  - ac: 1\n    manual: 'by hand'\n  - ac: 2\n    manual: 'by hand'\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n";

interface Check {
  replies?: ModelReply[];
  explorer?: Config['explorer'];
  pages?: BrowserDriver;
  ui?: Config['ui'];
  skip?: boolean;
  resumed?: boolean;
}

/** A run in `reviewing` with two criteria, read by the inspector after the real explorer ran on fakes. */
function arrange() {
  const { state, tempDir } = changedUiRun();
  const folder = join(state.runFolder, 'runs', 'run-1');
  putFile(folder, 'plan.md', PLAN);
  putFile(folder, 'context/pack.json', `${JSON.stringify({ criteria: CRITERIA, protected_globs: [] })}\n`);
  const { config } = loadConfig({ env: state.fx.sb.env, repoPath: state.fx.repo.path });
  const { reader } = state.run.context;
  const { env } = state.fx.sb;
  return {
    state,
    folder,
    explore: (check: Check) =>
      runExploring(state.run, {
        config: { ...config, ui: 'ui' in check ? check.ui : UI, explorer: check.explorer },
        model: 'example-model',
        runtime: scriptedModel(state, check.replies ?? [], { costUsd: 0.1 }).runtime,
        ui: { spawner: createFakeSpawner({ open: true }), browser: createFakeUiBrowser(), pages: check.pages ?? createFakeBrowserDriver() },
        criteria: CRITERIA,
        writeScope: { config: scopeConfig(), tempDir },
        budget: openBudget(state.run, { rateTable: {}, minutes: 30, expectedUsage: [] }),
        skip: check.skip,
        resumed: check.resumed,
      }),
    page: () => {
      const page = readExplorer({ reader: openEventLogReadOnly({ env }), env, runId: 'run-1' }).explorer;
      if (page === null) throw new Error('no explorer');
      return page;
    },
    reader,
    env,
  };
}

const verdicts = (page: ReturnType<ReturnType<typeof arrange>['page']>) => page.criteria.map(({ ac, verdict, note, own }) => [ac, verdict, note, own]);

describe('what the inspector reads about the explorer', () => {
  test('a finished check has every verdict with its criterion, the usage and the files', async () => {
    const box = arrange();
    await box.explore({ replies: [click('e1'), { actions: [], verdicts: [{ ac: 1, verdict: 'seen', note: 'listed' }, { ac: 2, verdict: 'broken', note: 'stays 0' }] }] });

    const page = box.page();

    expect(page).toMatchObject({
      state: 'finished',
      skipped: null,
      next: null,
      url: HOME,
      progress: 'ok',
      criteria: [
        { ac: 1, text: 'Adding an item lists it', verdict: 'seen', note: 'listed', own: true },
        { ac: 2, text: 'The count goes up', verdict: 'broken', note: 'stays 0', own: true },
      ],
      check: { limits: { rounds: 15, minutes: 10, usd: 1.5 }, model_calls: 2, limit_hit: null },
      steps_file: { path: 'explore/steps.json' },
      attempts: [{ attempt: 1, status: 'done', video: { path: 'explore/video.webm', bytes: 10, url: '/api/runs/run-1/explorer/video/1' }, trace: { path: 'explore/trace.zip', bytes: 10 } }],
    });
    expect(page.actions).toEqual(savedProgress(box.state).actions);
  });

  test('a limit pauses the run, and a "not seen" of the explorer stays apart from an open criterion', async () => {
    const box = arrange();
    await expect(box.explore({ explorer: { rounds: 1 }, replies: [{ actions: [], verdicts: [{ ac: 1, verdict: 'not seen', note: 'no list on the page' }] }] })).rejects.toMatchObject({ code: 'explore_stopped' });

    expect(box.page()).toMatchObject({ state: 'limit', next: expect.stringContaining('--skip-explorer'), check: { limit_hit: 'rounds', limits: { rounds: 1 } } });
    expect(verdicts(box.page())).toEqual([[1, 'not seen', 'no list on the page', true], [2, null, '', false]]);
  });

  test('a check that was skipped has its reason and nothing of an earlier check', async () => {
    const box = arrange();
    await box.explore({ replies: [seen(1, 2)] });
    box.state.fx.log.appendEvent({ run_id: 'run-1', type: 'review', status: 'ok', payload: { verdict: 'approve', outcome: 'approve', problems: [] } });
    box.state.fx.deps.advance(1000);
    await box.explore({ ui: undefined });

    expect(box.page()).toMatchObject({ state: 'skipped', skipped: 'The repo config has no ui block.', progress: 'none', check: null, steps_file: null, attempts: [], actions: [] });
    expect(verdicts(box.page())).toEqual([[1, null, '', false], [2, null, '', false]]);
  });

  test('run detail gets a mark for an explorer that never started, until the code is reviewed again', async () => {
    const box = arrange();
    await box.explore({ ui: undefined });
    const marks = async () =>
      (await readRun({ reader: openEventLogReadOnly({ env: box.env }), processTable: createFakeProcessTable(), runId: 'run-1', env: box.env, nowIso: '2026-01-01T10:00:00.000Z', nowMs: 0 })).run?.marks;

    expect(await marks()).toMatchObject([{ type: 'explorer', outcome: 'The repo config has no ui block.' }]);

    box.state.fx.log.appendEvent({ run_id: 'run-1', type: 'review', status: 'ok', payload: { verdict: 'approve', outcome: 'approve', problems: [] } });
    expect(await marks()).toEqual([]);
  });

  test('a login wait shows what was saved, and is over once the run goes on', async () => {
    const box = arrange();
    const pages = createFakeBrowserDriver({ redirects: { [HOME]: `${HOME}login?code=secret` } });
    await expect(box.explore({ pages, replies: [{ ...seen(1), login: true }] })).rejects.toMatchObject({ code: 'explore_stopped' });

    expect(box.page()).toMatchObject({ state: 'login', check: { login_url: `${HOME}login` }, next: expect.stringContaining('factory resume FE-123 --skip-explorer'), attempts: [{ attempt: 1, video: { bytes: 10 } }] });
    expect(verdicts(box.page())).toEqual([[1, 'seen', '', true], [2, null, '', false]]);

    box.state.run.transition('reviewing');
    expect(box.page().state).toBe('running');
    await box.explore({ resumed: true, replies: [seen(2)] });
    expect(box.page()).toMatchObject({ state: 'finished', next: null, attempts: [{ attempt: 1 }, { attempt: 2 }] });
  });

  test('a resume that stops again before a new attempt no longer waits for a login', async () => {
    const box = arrange();
    await expect(box.explore({ replies: [{ ...seen(1), login: true }] })).rejects.toMatchObject({ code: 'explore_stopped' });
    expect(box.page().state).toBe('login');

    box.state.fx.log.appendEvent({ run_id: 'run-1', type: 'resumed', payload: { from: 'needs_human', step: 'explore-1', base_commit: 'abc123', cap_usd_effective: null, processes: [] } });
    expect(box.page().state).toBe('failed');
  });

  test('a run that went on to the draft PR without a result of the explorer is skipped, not running or failed', async () => {
    const box = arrange();
    await expect(box.explore({ replies: [seen(1), {}, {}] })).rejects.toMatchObject({ code: 'explore_stopped' });
    const skipped = { state: 'skipped', skipped: 'The run went on to the draft PR without a result of the explorer.', next: null, attempts: [{ attempt: 1 }, { attempt: 2 }] };

    box.state.run.transition('reviewing');
    box.state.run.transition('opening_pr');
    expect(box.page()).toMatchObject(skipped);
    // A stop of the draft PR is not a failure of the explorer.
    box.state.run.transition('needs_human');
    expect(box.page()).toMatchObject(skipped);
    expect(verdicts(box.page())).toEqual([[1, 'seen', '', true], [2, null, '', false]]);
  });

  test('--skip-explorer after a new review lists no attempt of the check before', async () => {
    const box = arrange();
    await box.explore({ replies: [seen(1, 2)] });
    box.state.fx.log.upsertStep({ run_id: 'run-1', step: 'review-1', attempt: 2, role: 'reviewer', status: 'done' });
    box.state.fx.log.appendEvent({ run_id: 'run-1', type: 'review', status: 'ok', payload: { verdict: 'approve', outcome: 'approve', problems: [] } });
    box.state.fx.deps.advance(1000);
    await box.explore({ skip: true });

    expect(box.page()).toMatchObject({ state: 'skipped', skipped: 'skipped by --skip-explorer', attempts: [], actions: [] });
  });

  test('the title and the element of an action are redacted when they are read', async () => {
    const box = arrange();
    await box.explore({ replies: [click('e1'), seen(1, 2)] });
    const file = join(box.folder, 'explore', 'steps.json');
    const said = 'Open ghp_abcdefghijklmnopqrstuvwxyz0123456789';
    writeFileSync(file, readFileSync(file, 'utf8').replace('"action": "click e1"', `"action": "click e1", "title": "${said}", "target": "${said}"`));

    expect(box.page().actions[1]).toMatchObject({ title: 'Open [REDACTED]', target: 'Open [REDACTED]' });
  });

  test('a cap that stops the run after the last verdict leaves the check finished', async () => {
    const box = arrange();
    box.state.fx.log.updateRunCap('run-1', 0.15);
    await expect(box.explore({ replies: [seen(1), seen(2)] })).rejects.toMatchObject({ code: 'explore_stopped' });

    expect(box.state.run.status()).toBe('budget');
    expect(box.page()).toMatchObject({ state: 'finished', next: null });
    expect(verdicts(box.page())).toEqual([[1, 'seen', '', true], [2, 'seen', '', true]]);
  });

  test('two failed attempts keep their own files and failures, and --skip-explorer keeps the saved verdicts', async () => {
    const box = arrange();
    await expect(box.explore({ replies: [seen(1), {}, {}] })).rejects.toMatchObject({ code: 'explore_stopped' });

    const failure = "The model's reply could not be used: it does not match the reply format.";
    expect(box.page()).toMatchObject({
      state: 'failed',
      next: expect.stringContaining(failure),
      attempts: [
        { attempt: 1, status: 'failed', exit_reason: 'malformed', failure, video: { path: 'explore/video.webm' } },
        { attempt: 2, status: 'failed', exit_reason: 'schema_invalid', failure, video: { path: 'explore/attempt-2/video.webm', url: '/api/runs/run-1/explorer/video/2' } },
      ],
    });
    expect(verdicts(box.page())).toEqual([[1, 'seen', '', true], [2, null, '', false]]);

    box.state.run.transition('reviewing');
    await box.explore({ resumed: true, skip: true });
    expect(box.page()).toMatchObject({ state: 'skipped', skipped: 'skipped by --skip-explorer', progress: 'ok', attempts: [{ attempt: 1 }, { attempt: 2 }] });
    expect(verdicts(box.page())).toEqual([[1, 'seen', '', true], [2, 'not checkable', 'skipped by --skip-explorer', false]]);
  });

  test('a new check never shows the verdicts, actions or files of the one before', async () => {
    const box = arrange();
    await box.explore({ replies: [seen(1, 2)] });
    let during: ReturnType<typeof box.page> | undefined;
    await box.explore({
      replies: [
        () => {
          during = box.page();
          return { parsed: seen(1, 2) };
        },
      ],
    });

    expect(during).toMatchObject({ state: 'running', attempts: [{ attempt: 2, status: 'running', video: null, no_video: null }] });
    expect(during && verdicts(during)).toEqual([[1, null, '', false], [2, null, '', false]]);
    // The new check saves its actions after the round.
    expect(during?.actions).toEqual([]);

    box.state.fx.log.upsertStep({ run_id: 'run-1', step: 'review-1', attempt: 2, role: 'reviewer', status: 'done' });
    box.state.fx.log.appendEvent({ run_id: 'run-1', type: 'review', status: 'ok', payload: { verdict: 'approve', outcome: 'approve', problems: [] } });
    expect(box.page()).toMatchObject({ state: 'outdated', progress: 'none', check: null, attempts: [], actions: [] });
    expect(verdicts(box.page())).toEqual([[1, null, '', false], [2, null, '', false]]);
  });

  test('no ffmpeg, a video that is gone, and a steps.json that is damaged or gone are told apart', async () => {
    const box = arrange();
    await box.explore({ replies: [seen(1, 2)] });
    rmSync(join(box.folder, 'explore', 'video.webm'));
    expect(box.page().attempts).toMatchObject([{ no_video: null, video: { bytes: null } }]);

    writeFileSync(join(box.folder, 'explore', 'steps.json'), '{"actions": [');
    expect(box.page()).toMatchObject({ state: 'finished', progress: 'invalid', check: null, criteria: [{ verdict: 'seen' }, { verdict: 'seen' }], attempts: [{ attempt: 1, video: null }] });
    rmSync(join(box.folder, 'explore', 'steps.json'));
    expect(box.page()).toMatchObject({ progress: 'missing', steps_file: null });

    const other = arrange();
    await other.explore({ pages: createFakeBrowserDriver({ ffmpeg: false }), replies: [seen(1, 2)] });
    expect(other.page()).toMatchObject({ attempts: [{ no_video: 'ffmpeg not installed', video: null, trace: { path: 'explore/trace.zip' } }], actions: [{ at_ms: null }] });
  });

  test('a run that never got to the explorer has none', () => {
    const box = arrange();
    expect(readExplorer({ reader: box.reader, env: box.env, runId: 'run-1' }).explorer).toBeNull();
    expect(readExplorer({ reader: box.reader, env: box.env, runId: 'run-9' }).explorer).toBeNull();
  });
});

test('the conversation of an explorer attempt is its round prompts in order, redacted', async () => {
  const box = arrange();
  // The tenth round sorts after the second.
  await box.explore({ replies: [...Array.from({ length: 9 }, () => click('e1')), {}, seen(1, 2)] });
  const read = (attempt: string) => readConversation({ reader: box.reader, env: { ...box.env, MY_API_TOKEN: 'The count goes up' }, runId: 'run-1', step: 'explore-1', attempt }).conversation;

  expect(read('1')?.records.map((record) => 'path' in record && record.path)).toEqual(Array.from({ length: 10 }, (_, index) => `runs/run-1/prompts/explore-1-round-${index + 1}.md`));
  expect(read('2')?.records).toEqual([{ kind: 'prompt', path: 'runs/run-1/prompts/explore-1-2-round-1.md', at: '', text: expect.stringContaining('ac-2: [REDACTED]') }]);
  expect(read('2')).toMatchObject({ secrets: 1, empty_reason: null, live: false });
  expect(read('3')).toMatchObject({ records: [], empty_reason: 'missing' });
});

describe('GET /api/runs/:id/explorer/video/:attempt', () => {
  async function served() {
    const box = arrange();
    pointEnvAt(box.state);
    await box.explore({ replies: [{}, seen(1, 2)] });
    const run = await runCapture(['inspect'], { commands: { inspect: createInspectCommand({ processTable: createFakeProcessTable(), deps: box.state.fx.deps }) } });
    expect(run.exitCode, run.stderr).toBe(0);
    // SAFETY: the command listens on a TCP port.
    const port = (openInspectServers.at(-1)?.address() as AddressInfo | null)?.port;
    const get = (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${port}/api/runs/${path}`, init);
    return { ...box, get };
  }

  test('serves the video of the attempt as video/webm, whole and by byte range', async () => {
    const { get, folder } = await served();
    writeFileSync(join(folder, 'explore', 'attempt-2', 'video.webm'), 'second-video');

    const whole = await get('run-1/explorer/video/2');
    expect([whole.status, whole.headers.get('content-type'), whole.headers.get('x-content-type-options'), await whole.text()]).toEqual([200, 'video/webm', 'nosniff', 'second-video']);
    const part = await get('run-1/explorer/video/2', { headers: { Range: 'bytes=7-11' } });
    expect([part.status, part.headers.get('content-range'), part.headers.get('content-type'), await part.text()]).toEqual([206, 'bytes 7-11/12', 'video/webm', 'video']);
    expect((await get('run-1/explorer/video/2', { headers: { Range: 'bytes=99-' } })).status).toBe(416);
    expect(await (await get('run-1/explorer')).json()).toMatchObject({ schema_version: 1, explorer: { state: 'finished' } });
    expect((await get('run-1/explorer/video/2', { method: 'POST' })).status).toBe(405);
  });

  test.each<[string, (folder: string) => void]>([
    ['a path out of the run folder', (folder) => setVideo(folder, '../../../../secret.webm')],
    ['an absolute path', (folder) => setVideo(folder, '/etc/hosts')],
    ['a link out of the run folder', (folder) => {
      rmSync(join(folder, 'explore', 'video.webm'));
      symlinkSync('/etc/hosts', join(folder, 'explore', 'video.webm'));
    }],
    ['a folder', (folder) => setVideo(folder, 'explore')],
    ['no video', (folder) => setVideo(folder, null)],
    ['a file that is gone', (folder) => rmSync(join(folder, 'explore', 'video.webm'))],
  ])('%s is not found', async (_name, change) => {
    const { get, folder } = await served();
    putFile(join(folder, '..', '..', '..', '..'), 'secret.webm', 'secret');
    expect(existsSync(join(folder, '../../../../secret.webm'))).toBe(true);
    change(folder);

    expect((await get('run-1/explorer/video/1')).status).toBe(404);
  });

  test.each(['run-1/explorer/video/3', 'run-1/explorer/video/x', 'run-1/explorer/video/..%2f..%2fplan.md', 'run-9/explorer/video/1'])('%s is not found', async (path) => {
    const { get } = await served();
    expect((await get(path)).status).toBe(404);
  });
});

function setVideo(folder: string, video: string | null): void {
  const path = join(folder, 'explore', 'steps.json');
  // SAFETY: the explorer wrote this file.
  const saved = JSON.parse(readFileSync(path, 'utf8')) as { recordings: object[] };
  writeFileSync(path, JSON.stringify({ ...saved, recordings: saved.recordings.map((entry, index) => (index === 0 ? { ...entry, video } : entry)) }));
}
