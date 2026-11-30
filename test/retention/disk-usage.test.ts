import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { DISK_WARNING_BYTES, diskReport, diskWarning, measureDiskUse } from '../../src/retention/disk-usage.js';
import { eventLogSandbox } from '../support/event-log.js';
import { FILE_BYTES, GIB, RUN_FOLDER_BYTES, retentionFixture } from '../support/retention.js';
import { cleanupStatusTest } from '../support/status.js';
import { makeTempHome } from '../support/temp-home.js';

afterEach(cleanupStatusTest);

describe('disk warning threshold', () => {
  test('the threshold is 10 GiB', () => {
    expect(DISK_WARNING_BYTES).toBe(10_737_418_240);
  });

  test('a total of exactly 10 GiB or less has no warning; one byte more has one that names 10 GiB', () => {
    expect(diskWarning(0)).toBeUndefined();
    expect(diskWarning(10 * GIB)).toBeUndefined();
    expect(diskWarning(10 * GIB + 1)).toMatch(/10 GiB/);
    expect(diskWarning(50 * GIB)).toMatch(/10 GiB/);
  });
});

describe('diskReport', () => {
  test('diskReport leaves warning off at 4 bytes and appends it after total', () => {
    const small = diskReport({ worktrees: 1, runs: 2, db: 3, total: 4 });

    expect(small).toStrictEqual({ worktrees: 1, runs: 2, db: 3, total: 4 });
    expect(Object.keys(small)).toEqual(['worktrees', 'runs', 'db', 'total']);
    expect(Object.hasOwn(small, 'warning')).toBe(false);

    const big = diskReport({ worktrees: 1, runs: 2, db: 3, total: DISK_WARNING_BYTES + 1 });

    expect(Object.keys(big)).toEqual(['worktrees', 'runs', 'db', 'total', 'warning']);
    expect(big.warning).toBe(
      'The factory home uses 10.0 GiB, above the 10 GiB soft limit. Nothing is refused; run `factory clean` to apply the retention policy.',
    );
  });
});

describe('measureDiskUse', () => {
  test('counts the bytes of the worktrees, the run folders and the db, each in its own area', () => {
    const fx = retentionFixture();
    fx.seed({ runId: 'run-a', ticket: 'FE-201', worktree: false });
    mkdirSync(join(fx.worktreesRoot, 'example-frontend', 'FE-202'), { recursive: true });
    writeFileSync(join(fx.worktreesRoot, 'example-frontend', 'FE-202', 'blob.bin'), Buffer.alloc(4000));

    const use = measureDiskUse(fx.sb.env);

    expect(use.runs).toBe(RUN_FOLDER_BYTES);
    expect(use.worktrees).toBe(4000);
    expect(use.db).toBeGreaterThan(0);
    expect(use.total).toBeGreaterThanOrEqual(4000 + RUN_FOLDER_BYTES + use.db);
  });

  test('does not follow a symlink out of the factory roots', () => {
    const fx = retentionFixture();
    const outside = join(makeTempHome(), 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'big.bin'), Buffer.alloc(50_000));
    mkdirSync(fx.worktreesRoot, { recursive: true });
    writeFileSync(join(fx.worktreesRoot, 'own.bin'), Buffer.alloc(FILE_BYTES));
    symlinkSync(outside, join(fx.worktreesRoot, 'link-out'));

    const use = measureDiskUse(fx.sb.env);

    expect(use.worktrees).toBeLessThan(50_000);
  });

  test('with no factory home it returns zeros and creates nothing', () => {
    const sb = eventLogSandbox();

    expect(measureDiskUse(sb.env)).toEqual({ worktrees: 0, runs: 0, db: 0, total: 0 });
    expect(existsSync(sb.home)).toBe(false);
  });
});
