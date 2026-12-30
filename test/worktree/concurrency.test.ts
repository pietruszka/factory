import { afterEach, describe, expect, test } from 'vitest';

import { sessionOf } from '../../src/session/session.js';
import { assertCanStart, claimPaths } from '../../src/worktree/start.js';
import { cleanupEventLogTest } from '../support/event-log.js';
import { eventsOf, expectRefusal, worktreeFixture, type WorktreeFixture } from '../support/worktree-fixture.js';

afterEach(cleanupEventLogTest);

/** Run `run-1` waits for approval and wants to build; run `run-2` builds and holds `held`. */
function besideBuilding(held: readonly string[] | undefined, other: Parameters<WorktreeFixture['addBuilding']>[3] = {}): WorktreeFixture {
  const fx = worktreeFixture({ run: { status: 'awaiting_approval' } });
  fx.addBuilding('run-2', 'FE-2', held, other);
  return fx;
}

const start = (fx: WorktreeFixture, allowedPaths?: readonly string[]) => () => {
  assertCanStart({ reader: fx.reader, runId: 'run-1', allowedPaths });
};

const boundRun = (fx: WorktreeFixture) => sessionOf({ env: fx.sb.env, deps: fx.deps, log: fx.log, reader: fx.reader }).getRun('run-1');

describe('how many runs may build', () => {
  test('a second run of the same repo with disjoint allowed paths is allowed', () => {
    expect(start(besideBuilding(['src/a/**']), ['src/b/**'])).not.toThrow();
  });

  test('a run of another repo does not hold the paths of this one', () => {
    expect(start(besideBuilding(['src/**'], { repo: 'example-backend' }), ['src/**'])).not.toThrow();
  });

  test('a third building run is refused as worktree_busy, also in another repo', () => {
    const fx = besideBuilding(['src/a/**']);
    fx.addBuilding('run-3', 'FE-3', ['src/**'], { repo: 'example-backend' });

    expectRefusal(start(fx, ['src/c/**']), ['worktree_busy']);
  });
});

describe('a run that does not build', () => {
  test.each(['planning', 'awaiting_approval', 'needs_human', 'budget', 'timeout', 'killed', 'interrupted', 'passed', 'refused', 'breach', 'abandoned'])(
    'a run in %s holds neither its paths nor a slot',
    (status) => {
      const fx = besideBuilding(['src/**']);
      fx.addBuilding('run-3', 'FE-3', ['src/**']);
      fx.log.updateRunStatus('run-2', status);
      fx.log.updateRunStatus('run-3', status);

      expect(start(fx, ['src/**'])).not.toThrow();
    },
  );

  test('a review in gating holds nothing', () => {
    expect(start(besideBuilding(undefined, { flow: 'F', status: 'gating' }), ['src/**'])).not.toThrow();
  });
});

describe('claiming the paths', () => {
  test('saves the paths together with the status', () => {
    const fx = besideBuilding(['src/a/**']);
    const run = boundRun(fx);

    claimPaths(run, ['src/b/**'], 'building');

    expect(run.status()).toBe('building');
    expect(eventsOf(fx.reader, 'run-1', 'paths_claimed').map(({ payload }) => payload)).toEqual([{ allowed_paths: ['src/b/**'] }]);
  });

  test('a refused claim changes nothing', () => {
    const fx = besideBuilding(['src/**']);
    const run = boundRun(fx);

    expectRefusal(() => { claimPaths(run, ['src/a/**'], 'building'); }, ['worktree_overlap']);

    expect(run.status()).toBe('awaiting_approval');
    expect(eventsOf(fx.reader, 'run-1', 'paths_claimed')).toEqual([]);
  });

  test('a run that was killed in between keeps no claim', () => {
    const fx = worktreeFixture({ run: { status: 'killed' } });

    expect(() => { claimPaths(boundRun(fx), ['src/**'], 'building'); }).toThrow('was killed');

    expect(eventsOf(fx.reader, 'run-1', 'paths_claimed')).toEqual([]);
  });

  test('the paths of the latest claim count', () => {
    const fx = besideBuilding(['src/**']);
    fx.log.appendEvent({ run_id: 'run-2', type: 'paths_claimed', payload: { allowed_paths: ['docs/**'] } });

    expect(start(fx, ['src/**'])).not.toThrow();
  });
});

describe('overlapping allowed paths', () => {
  test('globs overlap unless their literal prefixes cannot share a path', () => {
    const fx = besideBuilding(['src/a/**']);
    const overlapping = [['src/**'], ['src/a/b/*.ts'], ['src/a*/x'], ['**/*.ts'], ['*.md'], ['docs/**', 'src/a/c.ts']];
    const disjoint = [['src/b/**'], ['src/ab/**'], ['docs/**'], ['docs/**', 'lib/*.ts']];

    for (const allowedPaths of overlapping) expectRefusal(start(fx, allowedPaths), ['worktree_overlap']);
    for (const allowedPaths of disjoint) expect(start(fx, allowedPaths)).not.toThrow();
  });

  test('a missing list overlaps everything in its repo', () => {
    expectRefusal(start(besideBuilding(['src/a/**'])), ['worktree_overlap']);
    expectRefusal(start(besideBuilding(['src/a/**']), []), ['worktree_overlap']);
    expectRefusal(start(besideBuilding(undefined), ['src/b/**']), ['worktree_overlap']);
  });
});
