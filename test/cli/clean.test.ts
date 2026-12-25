import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createStatusCommand } from '../../src/cli/status.js';
import { openEventLog } from '../../src/event-log/open.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { parseEnvelope, runCapture } from '../support/cli-harness.js';
import { eventLogSandbox } from '../support/event-log.js';
import {
  cleanCliWith,
  contentsUnder,
  dataOf,
  DAY,
  freshDeps,
  GIB,
  retentionFixture,
  RUN_FOLDER_BYTES,
  scriptedCodeHost,
} from '../support/retention.js';
import { cleanupStatusTest, pointEnvAt } from '../support/status.js';
import { makeTempHome } from '../support/temp-home.js';
import { factoryOwnedPaths, snapshotRepo } from '../support/work-repo.js';
import { eventsOf, listedWorktrees } from '../support/worktree-fixture.js';

afterEach(cleanupStatusTest);

describe('factory clean: an eligible worktree is removed with no age wait', () => {
  test("when a run's pull request merged, factory clean removes its worktree from the cache folder and leaves the work-repo checkout untouched", async () => {
    const fx = retentionFixture();
    const run = fx.seed({ runId: 'run-a', ticket: 'FE-201', pr: { number: 42, mergedAgoMs: 0 } });
    const checkoutBefore = snapshotRepo(fx.repo.path);
    expect(existsSync(run.worktree)).toBe(true);

    const result = await fx.cleanCli(['--json']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(existsSync(run.worktree)).toBe(false);
    expect((dataOf(result).worktrees_removed as Array<{ run_id: string }>).map((entry) => entry.run_id)).toEqual(['run-a']);
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed').map((event) => event.payload)).toEqual([
      { path: run.worktree, mode: 'linked' },
    ]);
    // The work repo keeps its working tree, index and refs, and no worktree metadata or factory-owned file.
    expect(snapshotRepo(fx.repo.path)).toEqual(checkoutBefore);
    expect(listedWorktrees(fx.repo.path)).toEqual([fx.repo.path]);
    expect(factoryOwnedPaths(fx.repo.path)).toEqual([]);
  });

  test('when a run was abandoned, factory clean removes its worktree from the cache folder', async () => {
    const fx = retentionFixture();
    const run = fx.seed({
      runId: 'run-a',
      ticket: 'FE-201',
      status: 'killed',
      outcomes: [{ outcome: 'abandoned', agoMs: 0 }],
    });

    const result = await fx.cleanCli();

    expect(result.exitCode, result.stderr).toBe(0);
    expect(existsSync(run.worktree)).toBe(false);
    expect(eventsOf(fx.reader, 'run-a', 'worktree_removed')).toHaveLength(1);
  });

  test('when a run has neither a merge time nor an abandoned outcome, factory clean leaves the worktree and the run folder', async () => {
    const fx = retentionFixture();
    const merged = fx.seed({ runId: 'run-a', ticket: 'FE-201', pr: { number: 42, mergedAgoMs: 0 } });
    const recentlyMerged = fx.seed({ runId: 'run-b', ticket: 'FE-202', pr: { number: 43, mergedAgoMs: DAY } });
    const abandoned = fx.seed({
      runId: 'run-c',
      ticket: 'FE-203',
      status: 'killed',
      outcomes: [{ outcome: 'abandoned', agoMs: 0 }],
    });
    const neither = fx.seed({ runId: 'run-d', ticket: 'FE-204', status: 'passed' });
    const neitherBefore = contentsUnder(neither.runFolder);
    const mergedBefore = contentsUnder(merged.runFolder);

    const result = await fx.cleanCli();

    expect(result.exitCode, result.stderr).toBe(0);
    expect(existsSync(merged.worktree)).toBe(false);
    expect(existsSync(recentlyMerged.worktree)).toBe(false);
    expect(existsSync(abandoned.worktree)).toBe(false);
    expect(existsSync(neither.worktree)).toBe(true);
    expect(contentsUnder(neither.runFolder)).toEqual(neitherBefore);
    expect(contentsUnder(merged.runFolder)).toEqual(mergedBefore);
  });
});

describe('factory clean: eligibility comes from factory.db or the PR merge time, never from file modification times', () => {
  test('factory clean uses the latest outcome and CodeHost mergedAt, and does not use file modification times', async () => {
    const fx = retentionFixture();
    const ended = fx.seed({ runId: 'run-a', ticket: 'FE-201', worktree: false, endedAgoMs: 31 * DAY });
    const abandoned = fx.seed({
      runId: 'run-b',
      ticket: 'FE-202',
      status: 'killed',
      outcomes: [{ outcome: 'abandoned', agoMs: 0 }],
    });
    const merged = fx.seed({ runId: 'run-c', ticket: 'FE-203', pr: { number: 42, mergedAgoMs: 0 } });
    const endedBefore = contentsUnder(ended.runFolder);
    const mergedBefore = contentsUnder(merged.runFolder);

    const result = await fx.cleanCli();

    expect(result.exitCode, result.stderr).toBe(0);
    expect(contentsUnder(ended.runFolder)).toEqual(endedBefore);
    expect(existsSync(abandoned.worktree)).toBe(false);
    expect(existsSync(merged.worktree)).toBe(false);
    expect(fx.codeHost.calls.map((call) => call.method)).toEqual(['fetchPullRequest']);
    expect(contentsUnder(merged.runFolder)).toEqual(mergedBefore);
  });

  test('a run with no ended_at, no abandoned outcome and no merge time is not cleaned, even if its files look old by mtime', async () => {
    const fx = retentionFixture();
    const run = fx.seed({
      runId: 'run-a',
      ticket: 'FE-201',
      status: 'killed',
      pr: { number: 42 },
      outcomes: [{ outcome: 'rejected', agoMs: 0 }],
    });
    const before = contentsUnder(run.runFolder);
    // The files were written a moment ago; winding the clock a year ahead makes them look a year old by mtime.
    fx.deps.advance(400 * DAY);

    const result = await fx.cleanCli();

    expect(result.exitCode, result.stderr).toBe(0);
    expect(existsSync(run.worktree)).toBe(true);
    expect(contentsUnder(run.runFolder)).toEqual(before);
  });
});

describe('factory clean: a missing db, other CLIs and the network', () => {
  test('with no factory.db it exits 0, reports nothing removed and creates nothing', async () => {
    const sb = eventLogSandbox();
    pointEnvAt(sb);

    const result = await cleanCliWith(sb.tmp, { deps: freshDeps(), codeHost: scriptedCodeHost() }, ['--json']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(dataOf(result)).toMatchObject({ worktrees_removed: [], worktrees_skipped: [] });
    expect(dataOf(result)).not.toHaveProperty('artifacts_deleted');
    expect(existsSync(sb.home)).toBe(false);
  });

  test('factory clean on an event log with no runs exits 0 and deletes nothing', async () => {
    const sb = eventLogSandbox();
    pointEnvAt(sb);
    const deps = freshDeps();
    openEventLog({ env: sb.env, deps }).close();

    const result = await cleanCliWith(sb.tmp, { deps, codeHost: scriptedCodeHost() }, ['--json']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(dataOf(result).worktrees_removed).toEqual([]);
    expect(dataOf(result)).not.toHaveProperty('artifacts_deleted');
    expect(existsSync(sb.dbPath)).toBe(true);
  });

  test('factory clean starts no agent, acli or gh CLI', async () => {
    const fx = retentionFixture();
    fx.seed({ runId: 'run-a', ticket: 'FE-201', pr: { number: 42, mergedAgoMs: 0 } });
    const bin = join(makeTempHome(), 'bin');
    const marker = join(makeTempHome(), 'started.log');
    mkdirSync(bin);
    for (const name of ['agent', 'cursor-agent', 'opencode', 'copilot', 'acli', 'gh']) {
      writeFileSync(join(bin, name), `#!/bin/sh\necho ${name} >> "${marker}"\nexit 1\n`, { mode: 0o755 });
    }
    process.env.PATH = `${bin}:${process.env.PATH ?? ''}`;

    const result = await fx.cleanCli();

    expect(result.exitCode, result.stderr).toBe(0);
    expect(existsSync(marker)).toBe(false);
  });
});

describe('factory clean: disk use per area', () => {
  test('factory clean shows disk use for worktrees, runs and the db', async () => {
    const fx = retentionFixture();
    // Nothing here is eligible, so the numbers are those of the seeded files.
    fx.seed({ runId: 'run-a', ticket: 'FE-201' });
    writeFileSync(join(fx.worktreesRoot, 'standalone-blob.bin'), Buffer.alloc(4000));

    const json = await fx.cleanCli(['--json']);
    const text = await fx.cleanCli();

    expect(json.exitCode, json.stderr).toBe(0);
    const disk = dataOf(json).disk as { worktrees: number; runs: number; db: number; total: number; warning?: string };
    expect(disk.runs).toBe(RUN_FOLDER_BYTES);
    expect(disk.worktrees).toBeGreaterThanOrEqual(4000 + 100);
    expect(disk.db).toBeGreaterThan(0);
    expect(disk.total).toBeGreaterThanOrEqual(disk.worktrees + disk.runs + disk.db);
    expect(disk.warning).toBeUndefined();
    expect(text.exitCode, text.stderr).toBe(0);
    expect(text.stdout).toMatch(/worktrees/i);
    expect(text.stdout).toMatch(/runs/i);
    expect(text.stdout).toMatch(/\bdb\b/i);
  });

  test('when the factory-home total is above 10 GiB, status and clean include a soft warning and still exit 0', async () => {
    const fx = retentionFixture();
    const measureDisk = () => ({ worktrees: 6 * GIB, runs: 4 * GIB, db: GIB, total: 11 * GIB });
    const statusCommand = createStatusCommand({
      deps: fx.deps,
      processTable: createFakeProcessTable(),
      measureDisk,
    });

    const clean = await fx.cleanCli(['--json'], { measureDisk });
    const cleanText = await fx.cleanCli([], { measureDisk });
    const status = await runCapture(['status', '--json'], { cwd: fx.sb.tmp, commands: { status: statusCommand } });
    const statusText = await runCapture(['status'], { cwd: fx.sb.tmp, commands: { status: statusCommand } });

    for (const run of [clean, cleanText, status, statusText]) expect(run.exitCode, run.stderr).toBe(0);
    for (const run of [clean, status]) {
      const disk = dataOf(run).disk as { worktrees: number; runs: number; db: number; warning?: string };
      expect([disk.worktrees, disk.runs, disk.db]).toEqual([6 * GIB, 4 * GIB, GIB]);
      expect(disk.warning).toMatch(/10 GiB/);
    }
    expect(parseEnvelope(clean).ok).toBe(true);
    expect(cleanText.stdout).toMatch(/warning/i);
    expect(statusText.stdout).toMatch(/warning/i);
  });

  test('at or below 10 GiB there is no warning', async () => {
    const fx = retentionFixture();
    const measureDisk = () => ({ worktrees: 5 * GIB, runs: 4 * GIB, db: GIB, total: 10 * GIB });

    const clean = await fx.cleanCli(['--json'], { measureDisk });

    expect(clean.exitCode, clean.stderr).toBe(0);
    const disk = dataOf(clean).disk as { total: number; warning?: string };
    expect(disk.total).toBe(10 * GIB);
    expect(disk.warning).toBeUndefined();
  });
});
