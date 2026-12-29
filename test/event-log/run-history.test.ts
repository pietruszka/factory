import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test } from 'vitest';

import { resumeRun } from '../../src/resume/resume-run.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { writeReport } from '../../src/run-folder/report.js';
import { recoveryOf } from '../../src/run-state/pre-approval-next.js';
import { phaseToResume } from '../../src/run-state/transition.js';
import { draftOf } from '../../src/cost/exit-report.js';
import { listRuns } from '../../src/status/list-runs.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { openRaw } from '../support/event-log.js';
import { resumeOptions, statusTrail, stoppedRun } from '../support/resume.js';
import { cleanupRunStateTest, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { cleanupStatusTest, HOUR, statusCli, statusFixture } from '../support/status.js';

afterEach(async () => {
  await cleanupRunStateTest();
  cleanupStatusTest();
});

const nextAction = (report: string): string | undefined => /## Next action\n\n(.+)\n/.exec(report)?.[1];

function reportOf(state: RunStateFixture): string {
  return readFileSync(
    writeReport({ env: state.fx.sb.env, log: state.fx.reader, runId: 'run-1', worktreePath: state.worktree }),
    'utf8',
  );
}

test('after two stops with the same status, factory status and the report show the next step of the later one', async () => {
  const fx = statusFixture();
  fx.addRun({ runId: 'run-1', ticket: 'FE-123', status: 'needs_human', lastEventAgoMs: HOUR });
  openRunFolder(fx.sb.env, { repo: 'example-frontend', ticket: 'FE-123' }).run('run-1').create();
  for (const [status, next] of [
    ['needs_human', 'the first stop'],
    ['needs_human', 'the second stop'],
    ['timeout', 'a stop with another status'],
  ] as const) {
    fx.log.appendEvent({ run_id: 'run-1', type: 'run_stop', status, payload: { next } });
  }

  const status = await statusCli(fx, ['FE-123', '--json']);
  const report = writeReport({
    env: fx.sb.env,
    log: fx.reader,
    runId: 'run-1',
    worktreePath: `${fx.sb.home}/cache/worktrees/example-frontend/FE-123`,
  });

  expect(JSON.parse(status.stdout)).toMatchObject({ data: { rows: [{ next: 'the second stop' }] } });
  expect(nextAction(readFileSync(report, 'utf8'))).toBe('the second stop');
});

test('a stopped run whose last status event is not its stored status resumes at the first step that is not done', async () => {
  const state = runStateFixture();
  stoppedRun(state, { left: 'verifying', stop: 'killed', steps: [] });
  state.arrange('interrupted');

  await resumeRun(state.run, resumeOptions(state, state.scenarioRuntime('session-id')));

  const trail = statusTrail(state);
  expect(trail[trail.indexOf('killed') + 1]).toBe('building');
});

/** What each reader answers for a run in `timeout` with one event that has this payload text. */
const READERS: Array<{ name: string; type: string; missing: unknown; read: (state: RunStateFixture) => unknown }> = [
  { name: 'the report', type: 'run_stop', missing: undefined, read: (state) => nextAction(reportOf(state)) },
  { name: 'the exit report', type: 'draft_pr', missing: 'none', read: (state) => draftOf(state.fx.reader, 'run-1') },
  { name: 'resume', type: 'run_status', missing: undefined, read: (state) => phaseToResume(state.context, 'run-1') },
  {
    name: 'the recovery advice',
    type: 'run_status',
    missing: undefined,
    read: (state) =>
      recoveryOf({
        env: state.fx.sb.env,
        reader: state.fx.reader,
        runId: 'run-1',
        repo: 'example-frontend',
        ticket: 'FE-123',
        status: 'timeout',
      }).left,
  },
];

function withPayload(type: string, payload: string | null): RunStateFixture {
  const state = runStateFixture();
  state.arrange('timeout');
  openRaw(state.fx.sb.dbPath)
    .prepare("INSERT INTO events (run_id, type, status, started_at, payload_json) VALUES ('run-1', ?, 'timeout', '2026-01-02T03:04:05.000Z', ?)")
    .run(type, payload);
  return state;
}

describe('an event with a payload that cannot be read', () => {
  test.each(READERS)('$name reads a missing payload as nothing', ({ type, missing, read }) => {
    expect(read(withPayload(type, null))).toBe(missing);
  });

  test.each(READERS)('$name refuses a damaged payload', ({ type, read }) => {
    for (const payload of ['{not-json', '{}']) {
      const state = withPayload(type, payload);
      expect(() => read(state)).toThrow(`Cannot read event type ${type}`);
    }
  });

  test.each([null, '{not-json', '{}'])('factory status refuses a stop with the payload %s', async (payload) => {
    const state = withPayload('run_stop', payload);

    await expect(
      listRuns({ reader: state.fx.reader, deps: state.fx.deps, processTable: createFakeProcessTable(), ticket: 'FE-123' }),
    ).rejects.toThrow('Cannot read event type run_stop');
  });
});
