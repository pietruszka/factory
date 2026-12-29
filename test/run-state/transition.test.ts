import { afterEach, describe, expect, test } from 'vitest';

import type { RunStatus } from '../../src/run-state/context.js';
import { transition } from '../../src/run-state/transition.js';
import { errorFields, thrownBy } from '../support/event-log.js';
import {
  cleanupRunStateTest,
  driveStubPipeline,
  makePassable,
  PHASE_ORDER,
  PHASE_ORDER_E,
  PHASE_ORDER_F,
  runStateFixture,
  STOP_STATUSES,
} from '../support/run-state.js';
import { expectRefusal } from '../support/worktree-fixture.js';

afterEach(cleanupRunStateTest);

describe('only legal transitions are allowed and every run ends in a terminal or stop status', () => {
  test('a happy-path transition along the phase order is allowed', () => {
    const state = runStateFixture();

    for (const to of PHASE_ORDER.slice(1)) {
      transition(state.context, 'run-1', to);

      expect(state.status()).toBe(to);
    }
  });

  test('a flow E happy-path transition walks reproducing after awaiting_approval', () => {
    const state = runStateFixture({ run: { flow: 'E' } });

    for (const to of PHASE_ORDER_E.slice(1)) {
      transition(state.context, 'run-1', to);

      expect(state.status()).toBe(to);
    }
  });

  test('a flow F happy-path transition walks gating, reviewing and drafting', () => {
    const state = runStateFixture({ run: { flow: 'F' } });

    for (const to of PHASE_ORDER_F.slice(1)) {
      transition(state.context, 'run-1', to);

      expect(state.status()).toBe(to);
    }
  });

  test('flow C walks to the mockup approval, loops through a change request and ends as approved', () => {
    const state = runStateFixture({ run: { flow: 'C' } });

    for (const to of [
      'routing',
      'context',
      'grilling',
      'mockup',
      'awaiting_mockup_approval',
      'changes_requested',
      'awaiting_mockup_approval',
      'approved',
    ] as const) {
      transition(state.context, 'run-1', to);

      expect(state.status()).toBe(to);
    }
    expect(state.rows("SELECT ended_at FROM runs WHERE run_id = 'run-1'")[0]?.ended_at).not.toBeNull();
    expectRefusal(() => transition(state.context, 'run-1', 'awaiting_mockup_approval'), ['illegal_transition']);
  });

  test('flow C cannot skip the approval or end as passed, and a stopped change request goes back to it', () => {
    const state = runStateFixture({ run: { flow: 'C' } });
    const illegal: Array<[from: string, to: RunStatus]> = [
      ['routing', 'planning'],
      ['mockup', 'approved'],
      ['changes_requested', 'approved'],
      ['awaiting_mockup_approval', 'passed'],
      ['awaiting_mockup_approval', 'building'],
    ];
    for (const [from, to] of illegal) {
      state.arrange(from);
      expectRefusal(() => transition(state.context, 'run-1', to), ['illegal_transition']);
    }

    state.arrange('changes_requested');
    transition(state.context, 'run-1', 'killed');
    expectRefusal(() => transition(state.context, 'run-1', 'mockup', { resume: true }), ['illegal_transition']);
    transition(state.context, 'run-1', 'changes_requested', { resume: true });
    expect(state.status()).toBe('changes_requested');
  });

  test('flow E awaiting_approval to building is illegal_transition and the stored status stays awaiting_approval', () => {
    const state = runStateFixture({ run: { flow: 'E' } });
    state.arrange('awaiting_approval');

    expectRefusal(() => transition(state.context, 'run-1', 'building'), ['illegal_transition']);

    expect(state.status()).toBe('awaiting_approval');
  });

  test('an out-of-order or terminal-to-phase transition is refused as illegal_transition (or the planned code), exit 2, and the stored status is unchanged', () => {
    const state = runStateFixture();
    const illegal: Array<[from: string, to: RunStatus]> = [
      ['preflight', 'building'],
      ['planning', 'opening_pr'],
      ['building', 'planning'],
      ['awaiting_approval', 'gating'],
      ['building', 'passed'],
      ['passed', 'building'],
      ['passed', 'needs_human'],
      ['refused', 'planning'],
      ['breach', 'building'],
    ];

    for (const [from, to] of illegal) {
      state.arrange(from);

      expectRefusal(() => transition(state.context, 'run-1', to), ['illegal_transition']);

      expect(state.status(), `${from} -> ${to}`).toBe(from);
    }
  });

  test('only a resume takes a killed run back to the phase it left', () => {
    const state = runStateFixture();
    state.arrange('reviewing');
    transition(state.context, 'run-1', 'killed');

    for (const to of ['reviewing', 'opening_pr', 'needs_human'] as const) {
      expect(errorFields(thrownBy(() => transition(state.context, 'run-1', to)))).toMatchObject({ code: 'run_killed', exitCode: 1 });
    }
    expect(state.status()).toBe('killed');

    transition(state.context, 'run-1', 'reviewing', { resume: true });
    expect(state.status()).toBe('reviewing');
  });

  test('a stopped run can continue back into the phase it left, and into no other phase', () => {
    for (const stop of ['interrupted', 'timeout', 'needs_human'] as const) {
      const state = runStateFixture();
      state.arrange('verifying');
      transition(state.context, 'run-1', stop);

      expectRefusal(() => transition(state.context, 'run-1', 'building'), ['illegal_transition']);
      expect(state.status(), stop).toBe(stop);

      transition(state.context, 'run-1', 'verifying');
      expect(state.status(), stop).toBe('verifying');
    }
  });

  test('passed is refused when the report is missing, and flow A files alone are not enough', () => {
    const state = runStateFixture();
    state.arrange('opening_pr');

    const refused = errorFields(thrownBy(() => transition(state.context, 'run-1', 'passed')));

    expect(refused.isFactoryError, refused.message).toBe(true);
    expect(refused.exitCode).toBe(2);
    expect(refused.next).toMatch(/\S/);
    expect(state.status()).toBe('opening_pr');

    makePassable(state);
    const filesOnly = errorFields(thrownBy(() => transition(state.context, 'run-1', 'passed')));

    expect(filesOnly).toMatchObject({
      code: 'passed_refused',
      message: 'Run run-1 cannot pass: flow A has no approving review event.',
      exitCode: 2,
    });
    expect(state.status()).toBe('opening_pr');
  });

  test('passed is refused for flow A when the approving review or the draft PR is missing', () => {
    const reviewOnly = runStateFixture();
    reviewOnly.arrange('opening_pr');
    makePassable(reviewOnly);
    reviewOnly.fx.log.appendEvent({
      run_id: 'run-1',
      type: 'review',
      status: 'ok',
      payload: { verdict: 'approve', outcome: 'approve', problems: [] },
    });

    const missingDraft = errorFields(thrownBy(() => transition(reviewOnly.context, 'run-1', 'passed')));

    expect(missingDraft).toMatchObject({
      code: 'passed_refused',
      message: 'Run run-1 cannot pass: flow A has no draft_pr event.',
      exitCode: 2,
    });
    expect(reviewOnly.status()).toBe('opening_pr');

    const changes = runStateFixture();
    changes.arrange('opening_pr');
    makePassable(changes);
    changes.fx.log.appendEvent({
      run_id: 'run-1',
      type: 'review',
      status: 'failed',
      payload: { verdict: 'changes_requested', outcome: 'changes_requested', problems: ['a blocking finding'] },
    });
    changes.fx.log.appendEvent({
      run_id: 'run-1',
      type: 'draft_pr',
      payload: { number: 1, url: 'https://example.invalid/pull/1' },
    });

    const notApproving = errorFields(thrownBy(() => transition(changes.context, 'run-1', 'passed')));

    expect(notApproving).toMatchObject({
      code: 'passed_refused',
      message: 'Run run-1 cannot pass: flow A has no approving review event.',
      exitCode: 2,
    });
    expect(changes.status()).toBe('opening_pr');

    const ready = runStateFixture();
    ready.arrange('opening_pr');
    makePassable(ready);
    ready.fx.log.appendEvent({
      run_id: 'run-1',
      type: 'review',
      status: 'ok',
      payload: { verdict: 'approve', outcome: 'approve', problems: [] },
    });
    ready.fx.log.appendEvent({
      run_id: 'run-1',
      type: 'draft_pr',
      payload: { number: 1, url: 'https://example.invalid/pull/1' },
    });

    transition(ready.context, 'run-1', 'passed');

    expect(ready.status()).toBe('passed');
  });

  test('a run driven by the step runner is not left in a phase: it ends as passed or as a stop status', async () => {
    const succeeded = runStateFixture();
    const failed = runStateFixture();

    const good = await driveStubPipeline(succeeded, 'edits');
    const bad = await driveStubPipeline(failed, 'fail');

    expect(good.final).toBe('passed');
    expect(succeeded.status()).toBe('passed');
    expect(STOP_STATUSES).toContain(bad.final);
    expect(failed.status()).toBe(bad.final);
    expect(PHASE_ORDER).not.toContain(failed.status());
  });
});

describe('a repeated library command does not duplicate state or side effects: transitions', () => {
  test('transitioning again to the current status is a no-op and does not write a duplicate history', () => {
    for (const [from, to] of [
      ['planning', 'planning'],
      ['building', 'needs_human'],
    ] as const) {
      const state = runStateFixture();
      state.arrange(from);
      transition(state.context, 'run-1', to);
      const eventCount = state.rows('SELECT id FROM events').length;
      const run = state.rows('SELECT status, ended_at FROM runs');
      state.fx.deps.advance(5_000);

      transition(state.context, 'run-1', to);

      expect(state.rows('SELECT id FROM events'), `${from} -> ${to}`).toHaveLength(eventCount);
      expect(state.rows('SELECT status, ended_at FROM runs')).toEqual(run);
      expect(state.status()).toBe(to);
    }
  });
});
