import { existsSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { parseEnvelope } from '../support/cli-harness.js';
import { dataOf, DAY, retentionFixture } from '../support/retention.js';
import { git } from '../support/work-repo.js';
import { cleanupStatusTest } from '../support/status.js';
import { makeTempHome } from '../support/temp-home.js';
import { eventsOf } from '../support/worktree-fixture.js';

afterEach(cleanupStatusTest);

function shareWorktree(fx: ReturnType<typeof retentionFixture>, runId: string, path: string): void {
  fx.log.appendEvent({
    run_id: runId,
    type: 'worktree_created',
    payload: { path, base_commit: fx.repo.baseCommit, mode: 'linked' },
  });
}

describe('worktree clean: a merge, an abandon, a breach or a refusal is eligible', () => {
  test('a killed or budget run without an abandoned outcome keeps its worktree, however old', async () => {
    const fx = retentionFixture();
    const killed = fx.seed({ runId: 'run-a', ticket: 'FE-201', status: 'killed', endedAgoMs: 40 * DAY });
    const budget = fx.seed({ runId: 'run-b', ticket: 'FE-202', status: 'budget', endedAgoMs: 40 * DAY });
    fx.deps.advance(100 * DAY);

    const result = await fx.clean();

    expect(result.worktrees_removed).toEqual([]);
    expect(existsSync(killed.worktree)).toBe(true);
    expect(existsSync(budget.worktree)).toBe(true);
    expect(fx.codeHost.calls).toEqual([]);
  });

  test('a failed pull request fetch keeps the worktree and does not fall back to file times', async () => {
    const fx = retentionFixture();
    const run = fx.seed({ runId: 'run-a', ticket: 'FE-201', pr: { number: 42, fetchFails: true } });
    // The worktree files were written a moment ago; a year later they look a year old by mtime.
    fx.deps.advance(365 * DAY);

    const result = await fx.clean();

    expect(fx.codeHost.calls.map((call) => call.method)).toEqual(['fetchPullRequest']);
    expect(result.worktrees_removed).toEqual([]);
    expect(existsSync(run.worktree)).toBe(true);
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed')).toEqual([]);
  });

  test('a pull request that is not merged keeps the worktree', async () => {
    const fx = retentionFixture();
    const open = fx.seed({ runId: 'run-a', ticket: 'FE-201', pr: { number: 42, mergedAgoMs: null } });
    const absent = fx.seed({ runId: 'run-b', ticket: 'FE-202', pr: { number: 43 } });
    fx.deps.advance(100 * DAY);

    const result = await fx.clean();

    expect(result.worktrees_removed).toEqual([]);
    expect(existsSync(open.worktree)).toBe(true);
    expect(existsSync(absent.worktree)).toBe(true);
  });

  test('a run with several plan parts keeps its worktree until the pull request of every part is merged', async () => {
    const fx = retentionFixture();
    const run = fx.seed({ runId: 'run-a', ticket: 'FE-201' });
    git(run.worktree, 'remote', 'add', 'origin', 'https://example.invalid/example-org/example-frontend.git');
    const merged = fx.deps.toIso(fx.deps.now());
    const open = (part: number): void => {
      fx.log.appendEvent({ run_id: 'run-a', type: 'draft_pr', payload: { number: 40 + part, part } });
      fx.codeHost.script(40 + part, merged);
    };
    const mergedNumbers = () => eventsOf(fx.reader, 'run-a', 'pr_merged').map(({ payload }) => (payload as { number: number }).number);
    fx.log.appendEvent({ run_id: 'run-a', type: 'part_started', payload: { part: 3, total: 3, title: 'Piece 3', base_commit: fx.repo.baseCommit } });
    open(1);
    open(2);

    // The third one never opened.
    expect((await fx.clean()).worktrees_removed).toEqual([]);

    open(3);
    fx.codeHost.script(43, null);
    expect((await fx.clean()).worktrees_removed).toEqual([]);
    expect(existsSync(run.worktree)).toBe(true);
    expect(mergedNumbers()).toEqual([41, 42]);

    fx.codeHost.script(43, merged);
    expect((await fx.clean()).worktrees_removed).toEqual([{ run_id: 'run-a', path: run.worktree }]);
    expect(existsSync(run.worktree)).toBe(false);
    expect(mergedNumbers()).toEqual([41, 42, 43]);
    const fetched = fx.codeHost.calls.flatMap(({ method, args }) => (method === 'fetchPullRequest' ? [(args as { number: number }).number] : []));
    expect(fetched).toEqual([41, 42, 43, 43]);
    const deleted = fx.codeHost.calls.flatMap(({ method, args }) => (method === 'deleteBranch' ? [(args as { branch: string }).branch] : []));
    expect(deleted).toEqual([1, 2, 3].map((part) => `factory/FE-201-run-a-part-${part}`));
  });

  test('a merged run with no draft_pr event is never fetched and keeps its worktree', async () => {
    const fx = retentionFixture();
    const run = fx.seed({ runId: 'run-a', ticket: 'FE-201', status: 'passed' });
    fx.deps.advance(100 * DAY);

    const result = await fx.clean();

    expect(fx.codeHost.calls).toEqual([]);
    expect(result.worktrees_removed).toEqual([]);
    expect(existsSync(run.worktree)).toBe(true);
  });

  test('only the latest outcome counts: abandoned and then accepted keeps the worktree, accepted and then abandoned removes it', async () => {
    const fx = retentionFixture();
    const reopened = fx.seed({
      runId: 'run-a',
      ticket: 'FE-201',
      status: 'killed',
      outcomes: [
        { outcome: 'abandoned', agoMs: 20 * DAY },
        { outcome: 'accepted', agoMs: 19 * DAY },
      ],
    });
    const abandonedLast = fx.seed({
      runId: 'run-b',
      ticket: 'FE-202',
      status: 'killed',
      outcomes: [
        { outcome: 'accepted', agoMs: 20 * DAY },
        { outcome: 'abandoned', agoMs: 19 * DAY },
      ],
    });

    const result = await fx.clean();

    expect(result.worktrees_removed.map((entry) => entry.run_id)).toEqual(['run-b']);
    expect(existsSync(reopened.worktree)).toBe(true);
    expect(existsSync(abandonedLast.worktree)).toBe(false);
  });

  test('an abandoned outcome on a run that waits for a login keeps the worktree under its dev server, until a kill stopped it', async () => {
    const fx = retentionFixture();
    const run = fx.seed({ runId: 'run-a', ticket: 'FE-201', status: 'needs_human', outcomes: [{ outcome: 'abandoned', agoMs: DAY }] });
    const row = fx.log.appendProcess({ run_id: 'run-a', step: 'explore-1', pid: 1, command: 'dev server', start_time: 'then' });

    const waiting = await fx.clean();
    expect(waiting.worktrees_removed).toEqual([]);
    expect(waiting.worktrees_skipped).toMatchObject([{ run_id: 'run-a', next: expect.stringContaining('factory kill FE-201') }]);

    fx.log.endProcess(row.id);
    expect((await fx.clean()).worktrees_removed).toEqual([{ run_id: 'run-a', path: run.worktree }]);
  });
});

describe('worktree clean: every run is judged on its own', () => {
  test('an older run whose pull request merged loses its worktree when the newer run of the same ticket has no worktree', async () => {
    const fx = retentionFixture();
    const older = fx.seed({ runId: 'run-a', ticket: 'FE-201', pr: { number: 42, mergedAgoMs: 8 * DAY } });
    fx.seed({ runId: 'run-b', ticket: 'FE-201', worktree: false, endedAgoMs: DAY });

    const result = await fx.clean();

    expect(result.worktrees_removed).toEqual([{ run_id: 'run-a', path: older.worktree }]);
    expect(existsSync(older.worktree)).toBe(false);
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed')).toHaveLength(1);
  });

  test('an older abandoned run loses its worktree when the newer run of the same ticket has no worktree', async () => {
    const fx = retentionFixture();
    const older = fx.seed({ runId: 'run-a', ticket: 'FE-201', status: 'killed', outcomes: [{ outcome: 'abandoned', agoMs: 8 * DAY }] });
    fx.seed({ runId: 'run-b', ticket: 'FE-201', worktree: false });

    const result = await fx.clean();

    expect(result.worktrees_removed).toEqual([{ run_id: 'run-a', path: older.worktree }]);
    expect(existsSync(older.worktree)).toBe(false);
  });

  test('two runs that record the same worktree path and are both abandoned remove it once, and the second finds it already gone', async () => {
    const fx = retentionFixture();
    const older = fx.seed({ runId: 'run-a', ticket: 'FE-201', outcomes: [{ outcome: 'abandoned', agoMs: 9 * DAY }] });
    fx.seed({ runId: 'run-b', ticket: 'FE-201', worktree: false, outcomes: [{ outcome: 'abandoned', agoMs: 8 * DAY }] });
    fx.log.appendEvent({
      run_id: 'run-b',
      type: 'worktree_created',
      payload: { path: older.worktree, base_commit: fx.repo.baseCommit, mode: 'linked' },
    });

    const result = await fx.clean();

    expect(result.worktrees_removed).toEqual([{ run_id: 'run-a', path: older.worktree }]);
    expect(result.worktrees_skipped).toEqual([]);
    expect(existsSync(older.worktree)).toBe(false);
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed')).toHaveLength(1);
    expect(eventsOf(fx.reader, 'run-b', 'worktree_removed')).toEqual([]);
  });
});

describe('worktree clean: a shared worktree stays while a newer run needs it', () => {
  // A successful `--json` command leaves stderr empty. The human sentence is `message`.
  test('when two runs record the same worktree path and the newer run is not eligible, factory clean leaves the worktree', async () => {
    const fx = retentionFixture();
    const older = fx.seed({ runId: 'run-a', ticket: 'FE-201', outcomes: [{ outcome: 'abandoned', agoMs: 8 * DAY }] });
    fx.seed({ runId: 'run-b', ticket: 'FE-201', worktree: false });
    shareWorktree(fx, 'run-b', older.worktree);
    const rowsBefore = fx.eventRows();

    const result = await fx.cleanCli(['--json']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(existsSync(older.worktree)).toBe(true);
    expect(dataOf(result).worktrees_removed).toEqual([]);
    expect(dataOf(result).worktrees_skipped).toEqual([]);
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed')).toEqual([]);
    expect(eventsOf(fx.reader, 'run-b', 'worktree_removed')).toEqual([]);
    expect(fx.codeHost.calls).toEqual([]);
    expect(fx.eventRows().slice(0, rowsBefore.length)).toEqual(rowsBefore);
    expect(result.stderr).toBe('');
    expect(parseEnvelope(result).message.startsWith('Nothing to clean.\n')).toBe(true);
  });

  test('when two runs record the same worktree path and only the older pull request merged, factory clean leaves the worktree and does not read the merge time', async () => {
    const fx = retentionFixture();
    const older = fx.seed({ runId: 'run-a', ticket: 'FE-201', pr: { number: 42, mergedAgoMs: 8 * DAY } });
    fx.seed({ runId: 'run-b', ticket: 'FE-201', worktree: false });
    shareWorktree(fx, 'run-b', older.worktree);
    const rowsBefore = fx.eventRows();

    const result = await fx.cleanCli(['--json']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(existsSync(older.worktree)).toBe(true);
    expect(dataOf(result).worktrees_removed).toEqual([]);
    expect(dataOf(result).worktrees_skipped).toEqual([]);
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed')).toEqual([]);
    expect(eventsOf(fx.reader, 'run-b', 'worktree_removed')).toEqual([]);
    expect(fx.codeHost.calls).toEqual([]);
    expect(fx.eventRows().slice(0, rowsBefore.length)).toEqual(rowsBefore);
    expect(result.stderr).toBe('');
    expect(parseEnvelope(result).message.startsWith('Nothing to clean.\n')).toBe(true);
  });

  test('when two runs record the same worktree path and the newer run is still building, factory clean leaves the worktree', async () => {
    const fx = retentionFixture();
    const older = fx.seed({ runId: 'run-a', ticket: 'FE-201', outcomes: [{ outcome: 'abandoned', agoMs: 8 * DAY }] });
    fx.seed({
      runId: 'run-b',
      ticket: 'FE-201',
      worktree: false,
      status: 'building',
      outcomes: [{ outcome: 'abandoned', agoMs: 8 * DAY }],
    });
    shareWorktree(fx, 'run-b', older.worktree);
    const rowsBefore = fx.eventRows();

    const result = await fx.cleanCli(['--json']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(existsSync(older.worktree)).toBe(true);
    expect(dataOf(result).worktrees_removed).toEqual([]);
    expect(dataOf(result).worktrees_skipped).toEqual([]);
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed')).toEqual([]);
    expect(eventsOf(fx.reader, 'run-b', 'worktree_removed')).toEqual([]);
    expect(fx.codeHost.calls).toEqual([]);
    expect(fx.eventRows().slice(0, rowsBefore.length)).toEqual(rowsBefore);
    expect(result.stderr).toBe('');
    expect(parseEnvelope(result).message.startsWith('Nothing to clean.\n')).toBe(true);
  });

  test('when two runs record the same worktree path and the newer run is killed and was abandoned, factory clean removes the worktree', async () => {
    const fx = retentionFixture();
    const older = fx.seed({ runId: 'run-a', ticket: 'FE-201', outcomes: [{ outcome: 'abandoned', agoMs: 8 * DAY }] });
    fx.seed({
      runId: 'run-b',
      ticket: 'FE-201',
      worktree: false,
      status: 'killed',
      outcomes: [{ outcome: 'abandoned', agoMs: 8 * DAY }],
    });
    shareWorktree(fx, 'run-b', older.worktree);
    const rowsBefore = fx.eventRows();

    const result = await fx.cleanCli(['--json']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(dataOf(result).worktrees_removed).toEqual([{ run_id: 'run-a', path: older.worktree }]);
    expect(existsSync(older.worktree)).toBe(false);
    expect(dataOf(result).worktrees_skipped).toEqual([]);
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed').map((event) => event.payload)).toEqual([
      { path: older.worktree, mode: 'linked' },
    ]);
    expect(eventsOf(fx.reader, 'run-b', 'worktree_removed')).toEqual([]);
    expect(fx.codeHost.calls).toEqual([]);
    expect(fx.eventRows().slice(0, rowsBefore.length)).toEqual(rowsBefore);
  });
});

describe('worktree clean: removal goes through removeWorktree', () => {
  test('a standalone clone of a merged run is removed and recorded', async () => {
    const fx = retentionFixture();
    const run = fx.seed({ runId: 'run-a', ticket: 'FE-201', mode: 'standalone', pr: { number: 42, mergedAgoMs: 8 * DAY } });

    const result = await fx.clean();

    expect(result.worktrees_removed).toEqual([{ run_id: 'run-a', path: run.worktree }]);
    expect(existsSync(run.worktree)).toBe(false);
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed').map((event) => event.payload)).toEqual([
      { path: run.worktree, mode: 'standalone' },
    ]);
  });

  test('a linked worktree whose work-repo checkout is missing is skipped with a next action and never deleted by hand', async () => {
    const fx = retentionFixture();
    const run = fx.seed({ runId: 'run-a', ticket: 'FE-201', pr: { number: 42, mergedAgoMs: 8 * DAY } });
    renameSync(fx.repo.path, `${fx.repo.path}-moved`);

    const result = await fx.clean();

    expect(result.worktrees_removed).toEqual([]);
    expect(result.worktrees_skipped).toHaveLength(1);
    expect(result.worktrees_skipped[0]).toMatchObject({ run_id: 'run-a', path: run.worktree });
    expect(result.worktrees_skipped[0]?.reason).toMatch(/\S/);
    expect(result.worktrees_skipped[0]?.next).toMatch(/\S/);
    expect(existsSync(run.worktree)).toBe(true);
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed')).toEqual([]);
  });
});

describe('worktree clean: removal never leaves the factory worktrees folder', () => {
  test.each(['linked', 'standalone'] as const)(
    'a %s worktree reached through a symlinked folder that points outside the worktrees folder is not removed, and the outside target is untouched',
    async (mode) => {
      const fx = retentionFixture();
      const run = fx.seed({ runId: 'run-a', ticket: 'FE-201', mode, pr: { number: 42, mergedAgoMs: 8 * DAY } });
      // The repo folder under the worktrees root becomes a link to a folder elsewhere; the recorded path stays the same.
      const linked = dirname(run.worktree);
      const outside = join(makeTempHome(), 'outside');
      mkdirSync(outside);
      renameSync(linked, join(outside, 'FE-201'));
      symlinkSync(join(outside, 'FE-201'), linked);
      const target = join(outside, 'FE-201', 'run-a');

      const result = await fx.clean();

      expect(result.worktrees_removed).toEqual([]);
      expect(result.worktrees_skipped).toHaveLength(1);
      expect(result.worktrees_skipped[0]).toMatchObject({ run_id: 'run-a', path: run.worktree });
      expect(result.worktrees_skipped[0]?.next).toMatch(/\S/);
      expect(existsSync(join(target, 'blob.bin'))).toBe(true);
      expect(existsSync(join(target, '.git'))).toBe(true);
      expect(eventsOf(fx.reader, 'run-a', 'worktree_removed')).toEqual([]);
    },
  );
});

function recordGitFile(fx: ReturnType<typeof retentionFixture>, runId: string, path: string): void {
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, '.git'), 'gitdir: fake\n');
  fx.log.appendEvent({
    run_id: runId,
    type: 'worktree_created',
    payload: { path, base_commit: fx.repo.baseCommit, mode: 'linked' },
  });
}

describe('worktree clean: breach and refused runs', () => {
  test('factory clean removes a breach or refused worktree with ended_at and leaves one with no ended_at', async () => {
    const fx = retentionFixture();
    const oldBreach = fx.seed({ runId: 'run-a', ticket: 'FE-201', status: 'breach', endedAgoMs: 8 * DAY });
    const oldRefused = fx.seed({ runId: 'run-b', ticket: 'FE-202', status: 'refused', endedAgoMs: 8 * DAY });
    const newBreach = fx.seed({ runId: 'run-c', ticket: 'FE-203', status: 'breach', endedAgoMs: DAY });
    const newRefused = fx.seed({ runId: 'run-d', ticket: 'FE-204', status: 'refused', endedAgoMs: DAY });
    const openBreach = fx.seed({ runId: 'run-e', ticket: 'FE-205', status: 'breach' });

    const result = await fx.clean();

    expect(result.worktrees_removed.map((entry) => entry.run_id).sort()).toEqual(['run-a', 'run-b', 'run-c', 'run-d']);
    expect(existsSync(oldBreach.worktree)).toBe(false);
    expect(existsSync(oldRefused.worktree)).toBe(false);
    expect(existsSync(newBreach.worktree)).toBe(false);
    expect(existsSync(newRefused.worktree)).toBe(false);
    expect(existsSync(openBreach.worktree)).toBe(true);
  });

  test('an abandoned parent path is left while a newer recorded path inside it still has .git', async () => {
    const fx = retentionFixture();
    const parent = join(fx.worktreesRoot, 'example-frontend', 'FE-123');
    const child = join(parent, 'run-new');
    fx.seed({
      runId: 'run-old',
      ticket: 'FE-301',
      status: 'killed',
      worktree: false,
      outcomes: [{ outcome: 'abandoned', agoMs: 8 * DAY }],
    });
    recordGitFile(fx, 'run-old', parent);
    fx.seed({ runId: 'run-new', ticket: 'FE-302', worktree: false, endedAgoMs: DAY });
    recordGitFile(fx, 'run-new', child);

    const result = await fx.clean();

    expect(existsSync(parent)).toBe(true);
    expect(existsSync(join(child, '.git'))).toBe(true);
    expect(result.worktrees_removed).toEqual([]);
    expect(result.worktrees_skipped).toEqual([]);
  });
});
