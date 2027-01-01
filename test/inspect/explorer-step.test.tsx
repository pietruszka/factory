// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { ExplorerBody } from '../../ui/hooks/use-explorer';
import { click } from '../support/click';
import { linkIn, RUN_FOLDER, RUN_URI, WORKTREE, WORKTREE_URI } from '../support/editor-link';
import { runDetailBody } from '../support/inspect-fixtures';
import { DEFAULT_SERVER, server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { see, text } from '../support/text';

const play = vi.fn(() => Promise.resolve());
const pause = vi.fn();
const methods: string[] = [];

beforeEach(() => {
  // jsdom has no media playback.
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pause);
  methods.length = 0;
  server.events.on('request:start', ({ request }) => void methods.push(request.method));
});
afterEach(() => {
  cleanup();
  server.events.removeAllListeners();
  vi.restoreAllMocks();
  play.mockClear();
  pause.mockClear();
});

type Attempt = ExplorerBody['attempts'][number];
type Action = ExplorerBody['actions'][number];

const TEXTS = ['Filter survives a reload', 'Back restores the filter', 'Empty filter has a message', 'Filter sends an event'];
const criterion = (ac: number, verdict: ExplorerBody['criteria'][number]['verdict'], note = '', own = verdict !== null) => ({ ac, text: TEXTS[ac - 1] ?? '', verdict, note, own });
const attempt = (number: number, over: Partial<Attempt> = {}): Attempt => {
  const dir = number === 1 ? 'explore' : `explore/attempt-${number}`;
  return {
    attempt: number, status: 'done', exit_reason: 'ok', failure: null, no_video: null,
    video: { path: `${dir}/video.webm`, bytes: 2048, url: `/api/runs/run-1/explorer/video/${number}` },
    trace: { path: `${dir}/trace.zip`, bytes: 1024 },
    ...over,
  };
};
const action = (round: number, at_ms: number | null, name: string, over: Partial<Action> = {}): Action => ({ attempt: 1, round, action: name, result: 'done', at_ms, ...over });
const CHECK: NonNullable<ExplorerBody['check']> = { limits: { rounds: 15, minutes: 10, usd: 1.5 }, model_calls: 3, duration_ms: 78_000, cost_usd: 0.21, limit_hit: null, login_url: null };

const FINISHED: ExplorerBody = {
  state: 'finished', skipped: null, next: null, url: 'http://127.0.0.1:5173/',
  criteria: [criterion(1, 'seen', 'stayed on Active'), criterion(2, 'broken', 'rows stayed'), criterion(3, 'not seen', 'both tabs had items'), criterion(4, 'not checkable', 'not in the page')],
  progress: 'ok', check: CHECK, steps_file: { path: 'explore/steps.json', bytes: 512 },
  attempts: [attempt(1)],
  actions: [action(1, 3000, 'navigate /'), action(2, 18_000, 'click e1'), action(2, 19_000, 'click e2', { result: 'ui_action_failed' }), action(3, 64_000, 'click e3')],
};
const RESUME = 'factory resume FE-123';
const nextOf = (problem: string) => `${problem}, then run ${RESUME}. To open the draft PR without the open checks, run ${RESUME} --skip-explorer.`;
const LOGIN: Partial<ExplorerBody> = {
  state: 'login', next: nextOf('The app asks for a login. Log in with a test account'),
  criteria: [criterion(1, 'seen'), criterion(2, null)], check: { ...CHECK, login_url: 'http://127.0.0.1:5173/login' },
};
const FAILURE = "The model's reply could not be used: it was not valid JSON.";
const FAILED: Partial<ExplorerBody> = {
  state: 'failed', next: nextOf(`${FAILURE} Fix the cause`),
  criteria: [criterion(1, 'seen', 'before the failure'), criterion(2, null)],
  attempts: [attempt(1, { status: 'failed', exit_reason: 'malformed', failure: FAILURE }), attempt(2, { status: 'failed', exit_reason: 'malformed', failure: FAILURE })],
  actions: [action(0, 1000, 'navigate /'), action(0, 2000, 'navigate /', { attempt: 2 }), action(1, 9000, 'click e4', { attempt: 2 })],
};
const SKIPPED: ExplorerBody = {
  ...FINISHED, state: 'skipped', skipped: 'The run has no mockup and no changed file matches ui.paths.', url: null, progress: 'none', check: null, steps_file: null,
  criteria: [criterion(1, null), criterion(2, null)], attempts: [], actions: [],
};
const MARK = { id: 9, type: 'explorer', started_at: '2026-12-01T00:28:10.000Z', ended_at: null, status: null, command: null, flow: null, tier: null, verifier: null, outcome: SKIPPED.skipped, number: null };

const usage = runDetailBody().run.totals;
const step = (name: string, number: number, status = 'done') => ({ step: name, attempt: number, role: 'explorer', model: 'example-model', purpose: null, exit_reason: status === 'failed' ? 'malformed' : 'ok', status, started_at: null, ended_at: null, usage });

/** Serves one run whose explorer is `explorer()`, read again on each request. */
function open(explorer: () => Partial<ExplorerBody> | null, { path = 'steps/explore-1', status = (): string => 'passed', marks = [] as object[], run = {} as object, rows = () => explorer()?.attempts ?? FINISHED.attempts } = {}): void {
  server.use(
    http.get('*/api/server', () => HttpResponse.json({ schema_version: 1, server: { ...DEFAULT_SERVER, poll_interval_ms: 20 } })),
    http.get('*/api/runs/:id/events', () => HttpResponse.json({ schema_version: 1, events: [] })),
    http.get('*/api/runs/:id/explorer', () => {
      const body = explorer();
      return HttpResponse.json({ schema_version: 1, explorer: body === null ? null : { ...FINISHED, ...body } });
    }),
    http.get('*/api/runs/:id/steps/:step/:attempt/conversation', ({ params }) => HttpResponse.json({
      schema_version: 1,
      conversation: {
        stem: 'explore-1', live: false, secrets: 0, empty_reason: null, prompt_path: '', prompt_bytes: null,
        records: [1, 2].map((round) => ({ kind: 'prompt', path: `runs/run-1/prompts/explore-1-round-${round}.md`, text: `attempt ${String(params.attempt)} prompt ${round} <b>`, at: '' })),
      },
    })),
    http.get('*/api/runs/:id/steps/:step/:attempt', () => HttpResponse.json({ schema_version: 1, step: { prompt: 'p', diff: null, plan: [], review: [], gaps: [] } })),
    http.get('*/api/runs/:id', () => HttpResponse.json({
      schema_version: 1,
      run: { ...runDetailBody().run, status: status(), marks, steps: [step('review-1', 1), ...rows().map((item) => step('explore-1', item.attempt, item.status))], ...run },
    })),
  );
  openAt(`/runs/run-1/${path}`);
}

const E = 'step-detail.explorer';
const video = () => screen.getByTestId<HTMLVideoElement>(`${E}.recording.video`);
/** The round of the one action that is marked. */
const playingRounds = () => screen.queryAllByRole('button', { current: true }).map((row) => row.parentElement?.dataset.testid?.split('.').at(-1));
const clickAction = (round: string, name: RegExp) => fireEvent.click(within(screen.getByTestId(`${E}.round.${round}`)).getByRole('button', { name }));
const verdicts = (group: 'own' | 'open') => within(screen.getByTestId(`${E}.criteria.${group}`)).getAllByTestId(/criterion\.\d+\.verdict$/).map((node) => node.textContent);

test('a finished check opened from run detail shows every verdict, the actions, the files and the usage', async () => {
  open(() => ({}), { path: '' });
  await see('run-detail.steps.explore-1-1.label');
  click('run-detail.steps.explore-1-1.label');

  expect(await see(`${E}.criteria.summary`)).toBe('4 criteria · 1 seen · 1 broken · 1 not seen · 1 not checkable');
  FINISHED.criteria.forEach(({ ac, text: said, verdict, note }) => {
    expect(text(`${E}.criterion.${ac}`)).toContain(said);
    expect(text(`${E}.criterion.${ac}.verdict`)).toBe(verdict);
    expect(text(`${E}.criterion.${ac}.note`)).toBe(note);
  });
  expect(text(`${E}.actions.attempt-1`)).toContain('ATTEMPT 1 · 3 ROUNDS');
  expect(text(`${E}.round.1-2`)).toBe('round 20:03.000click e1done0:04.000click e2ui_action_failed');
  expect([text(`${E}.file.steps`), text(`${E}.file.trace-1`), text(`${E}.file.video-1`)].map((row) => row.split(/[A-Z]/)[0])).toEqual(['explore/steps.json', 'explore/trace.zip', 'explore/video.webm']);
  expect([text(`${E}.usage.rounds`), text(`${E}.usage.minutes`), text(`${E}.usage.usd`)]).toEqual(['3/ 15 rounds', '1m 18s/ 10m 0s', '$0.21/ $1.50']);
  expect(screen.queryByTestId(`${E}.banner`)).toBeNull();
});

test('Round prompts shows the prompts of the open attempt as text, and a review step keeps Conversation', async () => {
  open(() => ({ attempts: [attempt(1), attempt(2)] }), { path: 'steps/explore-1/1' });
  await waitFor(() => expect(text('step-detail.tabs.prompts.count')).toBe('2'));
  expect(text('step-detail.tabs.prompts')).toBe('Round prompts2');
  click('step-detail.tabs.prompts');
  expect(await see(`${E}.prompt.2`)).toContain('attempt 1 prompt 2 <b>');
  cleanup();

  open(() => ({}), { path: 'steps/review-1/1' });
  expect(await see('step-detail.tabs.conversation')).toContain('Conversation');
  expect(screen.queryByTestId('step-detail.tabs.prompts')).toBeNull();
});

test('selecting an action seeks the paused video, and the round at the current time is marked playing', async () => {
  open(() => ({}));
  await see(`${E}.recording.time`);
  expect(video().getAttribute('src')).toBe('/api/runs/run-1/explorer/video/1');
  expect([play.mock.calls.length, playingRounds()]).toEqual([0, ['1-1']]);

  clickAction('1-3', /click e3/);
  expect(video().currentTime).toBe(63.5);
  expect(playingRounds()).toEqual(['1-3']);
  expect(text(`${E}.recording.now`)).toBe('round 3 · 0:06');

  video().currentTime = 20;
  fireEvent.timeUpdate(video());
  expect(playingRounds()).toEqual(['1-2']);

  fireEvent.change(screen.getByTestId(`${E}.recording.scrub`), { target: { value: '1' } });
  expect([video().currentTime, playingRounds()]).toEqual([3.5, ['1-1']]);

  click(`${E}.recording.play`);
  expect(play).toHaveBeenCalledOnce();
  expect(video().playbackRate).toBe(0.5);
  click(`${E}.recording.speed`);
  expect(video().playbackRate).toBe(1);
});

test('the action of the moment is marked in the list and named on the video', async () => {
  const deleted = 'click button "Delete"';
  open(() => ({ actions: [action(0, 100, 'navigate /'), action(1, 30_000, 'click e4', { target: 'button "Add"' }), action(1, 30_250, deleted), action(1, 30_500, deleted)] }));
  await see(`${E}.recording.time`);
  const now = () => [text(`${E}.recording.action`), screen.getAllByRole('button', { current: true }).map((row) => row.textContent)];
  expect(now()).toEqual(['navigate /', ['round 00:00.100navigate /▶ playingdone']]);

  const second = within(screen.getByTestId(`${E}.round.1-1`)).getAllByRole('button')[1];
  if (second === undefined) throw new Error('no second action');
  fireEvent.click(second);
  // Halfway from the action before, so it is this one that is marked.
  expect(video().currentTime).toBe(30.125);
  expect(now()).toEqual([deleted, [second.textContent]]);
  expect(second.textContent).toContain('▶ playing');

  video().currentTime = 30.1;
  fireEvent.timeUpdate(video());
  expect(text(`${E}.recording.action`)).toBe('click button "Add"');
});

test('the video plays without the waits for the model', async () => {
  open(() => ({}));
  await see(`${E}.recording.time`);
  const player = video();
  Object.defineProperty(player, 'duration', { value: 120, configurable: true });
  fireEvent.durationChange(player);
  // 2.5 to 5, 17.5 to 21 and 63.5 to 66 of the file.
  expect(text(`${E}.recording.time`)).toBe('0:00 / 0:08');
  expect(screen.getByText(/waits cut out/)).toBeDefined();

  const playTo = (seconds: number) => {
    player.currentTime = seconds;
    fireEvent.timeUpdate(player);
    return player.currentTime;
  };
  expect(playTo(10)).toBe(10);
  fireEvent.play(player);
  expect([0, 4, 5.1, 17.49, 20, 21.2].map(playTo)).toEqual([2.5, 4, 17.5, 17.49, 20, 63.5]);
  expect(pause).not.toHaveBeenCalled();
  playTo(66.1);
  expect(pause).toHaveBeenCalledOnce();
  expect(text(`${E}.recording.time`)).toBe('0:08 / 0:08');

  fireEvent.pause(player);
  click(`${E}.recording.play`);
  expect(player.currentTime).toBe(2.5);
});

test('the checks of one round have their own titles in the list, and a round of one action stays one line', async () => {
  const [one, two] = [{ title: 'Delete an item' }, { title: 'Edit an item' }];
  open(() => ({ actions: [action(1, 1000, 'navigate /', one), action(1, 2000, 'click e1', one), action(1, 3000, 'navigate /', two), action(2, 4000, 'click e2', one)] }));
  await see(`${E}.recording.time`);
  expect(screen.getAllByRole('heading', { level: 4 }).map((title) => title.textContent)).toEqual(['round 1Delete an item', 'Edit an item']);
  expect(text(`${E}.round.1-2`)).toBe('round 20:03.500click e2done');
});

test('an action names the element it used, and an older file without it keeps the ref', async () => {
  open(() => ({ actions: [action(1, 200, 'click e1', { target: 'button "Delete $&"' }), action(1, 900, 'type "e5" into f1e2', { target: 'textbox' }), action(1, 1000, 'click e3')] }));
  await see(`${E}.recording.time`);
  expect(text(`${E}.round.1-1`)).toBe('round 10:00.200click button "Delete $&"▶ playingdone0:00.900type "e5" into textboxdone0:01.000click e3done');
  clickAction('1-1', /click button "Delete/);
  expect(video().currentTime).toBe(0);
});

test('the names of local files open in the editor', async () => {
  const command = `agent -p Read your instructions at ${RUN_FOLDER}/prompts/explore-1-round-2.md. It is outside the worktree.`;
  const run = {
    worktree: WORKTREE,
    run_folder: { path: RUN_FOLDER, files: ['explore/steps.json', 'explore/trace.zip', 'explore/video.webm', 'prompts/explore-1-round-2.md'] },
    processes: [{ pid: 7, step: 'explore-1', started_at: null, ended_at: null, command }],
  };
  const said = 'Touch: src/App.tsx src/todo.test.ts, see http://127.0.0.1:5173/src/main.ts and/or e.g. this.';
  open(() => ({ criteria: [{ ...criterion(1, 'seen'), text: said }] }), { run });
  await see(`${E}.recording.time`);

  const steps = `${RUN_URI}/explore/steps.json`;
  await waitFor(() => expect(linkIn(`${E}.file.steps`)).toBe(steps));
  expect([linkIn(`${E}.file.trace-1`), linkIn(`${E}.file.video-1`)]).toEqual([`${RUN_URI}/explore/trace.zip`, `${RUN_URI}/explore/video.webm`]);
  expect(screen.getAllByRole('link', { name: /explore\/steps\.json$/ }).map((link) => link.getAttribute('href'))).toEqual([steps, steps, steps]);
  expect(screen.getAllByRole('link', { name: 'explore/video.webm' })).toHaveLength(2);
  expect(screen.getByRole('link', { name: `${RUN_FOLDER}/prompts/explore-1-round-2.md` }).parentElement?.textContent).toBe(command);
  const card = within(screen.getByTestId(`${E}.criterion.1`));
  expect(card.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([`${WORKTREE_URI}/src/App.tsx`, `${WORKTREE_URI}/src/todo.test.ts`]);
  expect(text(`${E}.criterion.1`)).toContain(said);
});

test('a source file that the next step names opens in the editor', async () => {
  open(() => ({ ...FAILED, next: 'Files changed while the run waited for a login: src/App.tsx. The review has not seen them.' }), { run: { worktree: WORKTREE }, status: () => 'needs_human' });
  await waitFor(() => expect(linkIn(`${E}.banner`)).toBe(`${WORKTREE_URI}/src/App.tsx`));
  expect(text(`${E}.banner`)).toContain('for a login: src/App.tsx. The review');
});

test('the corner of the video and a tip over the timeline name each round', async () => {
  open(() => ({ actions: [
    action(0, 500, 'navigate /'),
    action(1, 20_500, 'type "milk" into e8', { target: 'textbox "New task"' }), action(1, 21_000, 'click e9', { target: 'button "Add"' }), action(1, 22_000, 'click e10'),
    action(2, 40_500, 'click e17', { target: 'button "Delete milk"', title: 'Open the delete confirmation' }),
    action(3, 60_500, 'click e4'),
    action(4, 70_500, 'navigate /', { title: 'Add milk' }), action(4, 71_000, 'click button "Add"', { title: 'Add milk' }), action(4, 80_500, 'navigate /', { title: 'Edit tea' }),
  ] }));
  await see(`${E}.recording.time`);
  const scrub = screen.getByTestId(`${E}.recording.scrub`);
  Object.defineProperty(video(), 'duration', { value: 100, configurable: true });
  fireEvent.durationChange(video());
  const nowAt = (value: string) => {
    fireEvent.change(scrub, { target: { value } });
    return text(`${E}.recording.now`);
  };
  expect(['0', '2.5', '11.5', '14.5', '6.5', '9'].map(nowAt)).toEqual(['round 0 · 0:00 · Open the app', 'round 1 · 0:02 · Type "milk" into New task, click Add', 'round 4 · 0:11 · Add milk', 'round 4 · 0:14 · Edit tea', 'round 2 · 0:06 · Open the delete confirmation', 'round 3 · 0:09']);
  expect(scrub.getAttribute('aria-valuetext')).toBe('round 3 · 0:09');

  // 1714 px wide and 17 seconds without the waits, so 100 px is one second and the mark of round 2 is at 657 px.
  const row = scrub.parentElement;
  if (row === null) throw new Error('no timeline');
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1714, 14));
  const tipAt = (clientX: number) => {
    fireEvent(row, new MouseEvent('pointermove', { bubbles: true, clientX }));
    return text(`${E}.recording.tip`);
  };
  expect([652, 654, 5000].map(tipAt)).toEqual(['round 1 · 0:06 · Type "milk" into New task, click Add', 'round 2 · 0:06 · Open the delete confirmation', 'round 4 · 0:17 · Edit tea']);
  fireEvent.pointerLeave(row);
  expect(screen.queryByTestId(`${E}.recording.tip`)).toBeNull();
});

test('a reached limit is named, and a real "not seen" stays apart from a criterion that was never checked', async () => {
  open(() => ({ state: 'limit', check: { ...CHECK, model_calls: 15, limit_hit: 'rounds' }, criteria: [criterion(1, 'seen'), criterion(2, 'not seen', 'no list'), criterion(3, 'not seen', 'limit reached', false)] }));
  expect(await see(`${E}.banner.title`)).toBe('LIMIT REACHED · MODEL CALLS 15 / 15 (explorer.rounds)');
  expect(text(`${E}.usage.rounds.hit`)).toBe('LIMIT HIT');
  expect(text(`${E}.criteria.own`)).toContain('CHECKED BEFORE LIMIT · 2');
  expect(verdicts('own')).toEqual(['seen', 'not seen']);
  expect(text(`${E}.criterion.2.note`)).toBe('no list');
  expect(text(`${E}.criteria.open`)).toContain('NOT CHECKED · LIMIT REACHED · 1');
  expect(verdicts('open')).toEqual(['not checked · limit']);
  expect(text(`${E}.criterion.3.stored`)).toBe('not seen: limit reached');
});

test('a run that waits at a limit shows both commands', async () => {
  const next = `The explorer reached its limit of $1.50 (explorer.usd) with 1 criterion open. Only $0.41 is left under the cap. If that is worth the same limits once more, then run ${RESUME} --cap '+$2'. To open the draft PR without the open checks, run ${RESUME} --skip-explorer.`;
  open(() => ({ state: 'limit', next, check: { ...CHECK, limit_hit: 'usd' }, criteria: [criterion(1, 'seen'), { ...criterion(2, 'seen', '', false), verdict: null }] }), { status: () => 'needs_human' });
  expect(await see(`${E}.banner`)).toContain('If that is worth the same limits once more, then run:');
  expect(text(`${E}.banner.commands`)).toBe(`${RESUME} --cap '+$2' or skip the open checks: ${RESUME} --skip-explorer`);
  expect(text(`${E}.status`)).toBe('needs_human · limit reached');
  expect(verdicts('open')).toEqual(['not checked · limit']);
  expect(screen.queryByTestId(`${E}.criterion.2.stored`)).toBeNull();
});

test('an explorer that never started is linked from run detail and shows its reason and nothing else', async () => {
  open(() => SKIPPED, { path: '', marks: [MARK] });
  expect(await see('run-detail.steps.explore-1-skipped.status')).toBe('skipped');
  click('run-detail.steps.explore-1-skipped.label');

  expect(await see(`${E}.banner`)).toBe('EXPLORER SKIPPEDReason: The run has no mockup and no changed file matches ui.paths.Other skip triggers: the repo config has no ui block, or the run was resumed with --skip-explorer.');
  expect([text(`${E}.usage.rounds`), text(`${E}.usage.minutes`), text(`${E}.usage.usd`)]).toEqual(['–rounds', '–', '–']);
  expect([text('step-detail.rail.ended'), text('step-detail.rail.duration'), text('step-detail.cost')]).toEqual(['–', '–', '–']);
  expect(text(`${E}.criteria.empty`)).toBe('No explorer verdicts recorded');
  expect(text(`${E}.actions.empty`)).toContain('No actions ran');
  expect(text(`${E}.file.empty`)).toContain('No files recorded');
  expect(text('step-detail.rail.process')).toBe('not started');
  expect(screen.queryByTestId(`${E}.recording.video`)).toBeNull();
});

test('--skip-explorer keeps what was seen and names the skip on the rest', async () => {
  const skip = 'skipped by --skip-explorer';
  open(() => ({ state: 'skipped', skipped: skip, criteria: [criterion(1, 'seen', 'listed'), criterion(2, 'not checkable', skip, false)] }));
  expect(await see(`${E}.banner`)).toContain(`Reason: ${skip}`);
  expect(verdicts('own')).toEqual(['seen']);
  expect(verdicts('open')).toEqual(['not checkable']);
  expect(text(`${E}.criterion.2.note`)).toBe(skip);
  expect(video().getAttribute('src')).toBe('/api/runs/run-1/explorer/video/1');
});

test('a login wait shows the sign-in page, the commands and the partial video, and is gone after the resume', async () => {
  let resumed = false;
  open(() => (resumed ? {} : LOGIN), { status: () => (resumed ? 'passed' : 'needs_human') });
  expect(await see(`${E}.banner`)).toContain('Sign-in page: http://127.0.0.1:5173/login');
  expect(text(`${E}.banner.commands`)).toBe(`${RESUME} or skip the open checks: ${RESUME} --skip-explorer`);
  expect(text(`${E}.status`)).toBe('needs_human · login');
  expect(text(`${E}.criteria.own`)).toContain('CHECKED BEFORE LOGIN · 1');
  expect(verdicts('open')).toEqual(['pending · login']);
  expect(video().getAttribute('src')).toBe('/api/runs/run-1/explorer/video/1');

  resumed = true;
  await waitFor(() => expect(screen.queryByTestId(`${E}.banner`)).toBeNull());
  await waitFor(() => expect(text(`${E}.status`)).toBe('done'));
});

test('a resume that the run answers later than the explorer still updates the header and the prompts', async () => {
  let answered = false;
  let resumed = false;
  const both = { attempts: [attempt(1), attempt(2)] };
  open(() => {
    answered = resumed;
    return resumed ? both : LOGIN;
  }, { status: () => (answered ? 'passed' : 'needs_human'), rows: () => (answered ? both.attempts : [attempt(1)]) });
  await see(`${E}.banner`);

  resumed = true;
  await waitFor(() => expect(text(`${E}.attempt.2`)).toBe('attempt 2 \u00b7 done'));
  await waitFor(() => expect(text(`${E}.status`)).toBe('done'));
});

test('a page that was open before the explorer started shows the check once it runs', async () => {
  let started = false;
  open(() => (started ? { state: 'running' } : null), { status: () => 'reviewing', rows: () => (started ? [attempt(1)] : []) });
  expect(await see('step-detail.empty')).toBe('step not found');
  started = true;
  expect(await see(`${E}.criteria.summary`)).toContain('4 criteria');
});

test('a new attempt does not take away the video that plays', async () => {
  let more = false;
  open(() => ({ state: 'running', attempts: more ? [attempt(1), attempt(2, { status: 'running', video: null, trace: null })] : [attempt(1)] }), { status: () => 'reviewing' });
  await see(`${E}.recording.time`);
  fireEvent.play(video());
  const first = video();
  more = true;
  await see(`${E}.recording.attempt-2`);
  expect(video()).toBe(first);
  expect(screen.getByTestId(`${E}.recording.play`).getAttribute('aria-label')).toBe('Pause');

  click(`${E}.recording.attempt-2`);
  click(`${E}.recording.attempt-1`);
  expect(screen.getByTestId(`${E}.recording.play`).getAttribute('aria-label')).toBe('Play');
});

test.each(['killed', 'timeout', 'breach'] as const)('a run that stopped as %s is not called a failure of the explorer', async (status) => {
  open(() => ({ state: 'failed', attempts: [attempt(1, { status: 'failed', exit_reason: 'killed' })] }), { status: () => status });
  expect(await see(`${E}.banner.title`)).toBe(`RUN STOPPED (${status}) BEFORE THE EXPLORER FINISHED`);
});

test('round prompts that cannot be loaded say so', async () => {
  open(() => ({}), { path: 'steps/explore-1?tab=conversation' });
  server.use(http.get('*/api/runs/:id/steps/:step/:attempt/conversation', () => new HttpResponse(null, { status: 500 })));
  expect(await see(`${E}.prompts.error`)).toBe('could not load round prompts');
});

test('two failed attempts show the failure and both recordings, one at a time', async () => {
  open(() => FAILED, { status: () => 'needs_human' });
  expect(await see(`${E}.banner.title`)).toBe('EXPLORER FAILED TWICE · RUN STOPPED (needs_human)');
  expect(text(`${E}.banner`)).toContain(`Attempt 2 ended malformed.${FAILURE} Fix the cause, then run:`);
  expect(verdicts('own')).toEqual(['seen']);
  expect(verdicts('open')).toEqual(['unverified']);
  for (const id of ['actions.attempt-1', 'actions.attempt-2', 'file.trace-1', 'file.video-1', 'file.trace-2', 'file.video-2']) expect(text(`${E}.${id}`)).not.toBe('');
  const second = video();
  expect(second.getAttribute('src')).toBe('/api/runs/run-1/explorer/video/2');

  click(`${E}.recording.attempt-1`);
  expect(pause.mock.contexts).toContain(second);
  expect([video().getAttribute('src'), video().currentTime]).toEqual(['/api/runs/run-1/explorer/video/1', 0]);

  clickAction('2-1', /click e4/);
  expect([video().getAttribute('src'), video().currentTime]).toEqual(['/api/runs/run-1/explorer/video/2', 8.5]);
  expect(playingRounds()).toEqual(['2-1']);
});

test('without ffmpeg both lists say so, the trace stays, and no action can be played', async () => {
  open(() => ({ attempts: [attempt(1, { video: null, no_video: 'ffmpeg not installed' })], actions: [action(1, null, 'navigate /')] }));
  expect(await see(`${E}.recording.gap`)).toContain('no video (ffmpeg not installed)');
  expect(text(`${E}.recording.trace-1`)).toContain('explore/trace.zip');
  expect(text(`${E}.file.video-1`)).toContain('no video (ffmpeg not installed)');
  expect(text(`${E}.round.1-1`)).toBe('round 1navigate /done');
  expect(screen.queryByTestId(`${E}.recording.video`)).toBeNull();
});

test('a removed video, one the browser cannot play and one that is still being recorded are told apart', async () => {
  open(() => ({ attempts: [attempt(1, { video: { path: 'explore/video.webm', bytes: null, url: '/gone' } })] }));
  expect(await see(`${E}.recording.gap`)).toContain('video unavailableexplore/video.webm is no longer in the run folder');
  expect(text(`${E}.file.video-1`)).toContain('missing');
  expect(text(`${E}.round.1-1`)).toBe('round 1navigate /done');
  cleanup();

  open(() => ({}));
  await see(`${E}.recording.time`);
  fireEvent.error(video());
  expect(text(`${E}.recording.gap`)).toContain('The browser cannot play explore/video.webm');
  expect(text(`${E}.criterion.1.verdict`)).toBe('seen');
  cleanup();

  open(() => ({ state: 'running', attempts: [attempt(1, { status: 'running', exit_reason: null, video: null, trace: null })] }), { status: () => 'reviewing' });
  expect(await see(`${E}.recording.gap`)).toContain('The video is available when the attempt ends');
  cleanup();

  open(() => ({ state: 'running', attempts: [attempt(1, { status: 'running', video: null, no_video: 'ffmpeg not installed' })] }), { status: () => 'reviewing' });
  expect(await see(`${E}.recording.gap`)).toContain('no video (ffmpeg not installed)');
});

test.each([['invalid', 'explore/steps.json is damaged'], ['missing', 'explore/steps.json is missing']] as const)('a steps.json that is %s is named, and the verdicts stay', async (progress, title) => {
  open(() => ({ progress, check: null, steps_file: null, url: null, actions: [], attempts: [attempt(1, { video: null, trace: null })] }));
  expect(await see(`${E}.actions.gap`)).toContain(title);
  expect(text(`${E}.recording.gap`)).toContain('No video was saved for this attempt');
  expect(text(`${E}.usage.rounds`)).toBe('–rounds');
  expect(text(`${E}.criterion.2.verdict`)).toBe('broken');
});

test.each<[string, Partial<ExplorerBody>]>([['finished', {}], ['limit', { state: 'limit' }], ['skipped', SKIPPED], ['login', LOGIN], ['failed', FAILED]])('the %s page only reads', async (_state, body) => {
  open(() => body, { marks: body === SKIPPED ? [MARK] : [] });
  await see(`${E}.criteria.summary`);
  for (const button of screen.getAllByRole('button')) if (button.isConnected) fireEvent.click(button);
  click('step-detail.tabs.prompts');
  expect(screen.queryByRole('button', { name: /resume|retry|skip|approve|upload|delete|download/i })).toBeNull();
  expect(screen.queryByRole('link', { name: /resume|retry|skip|approve|upload|delete|download/i })).toBeNull();
  expect(document.querySelector('[download]')).toBeNull();
  expect(new Set(methods)).toEqual(new Set(['GET']));
});
