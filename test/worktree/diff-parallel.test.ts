import { execFile } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, test } from 'vitest';

import { cleanupEventLogTest } from '../support/event-log.js';
import { makeWorkRepo } from '../support/work-repo.js';
import { makeTempHome } from '../support/temp-home.js';

afterEach(cleanupEventLogTest);

const CHILD = join(import.meta.dirname, '..', 'support', 'diff-child.ts');

test('two runs that take their patches at the same time each get their own', async () => {
  const home = makeTempHome();
  const tempDir = join(home, 'tmp');
  mkdirSync(tempDir);
  const patchesOf = async (name: string): Promise<string[]> => {
    const repo = makeWorkRepo(join(home, name));
    writeFileSync(join(repo.path, `${name}.txt`), `${name}\n`);
    const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', CHILD, repo.path, repo.baseCommit, tempDir]);
    return JSON.parse(stdout) as string[];
  };

  const [one, two] = await Promise.all([patchesOf('one'), patchesOf('two')]);

  // One patch each, the same in every round, with the file of its own worktree.
  for (const [patches, own, other] of [[one, 'one', 'two'], [two, 'two', 'one']] as const) {
    expect(patches).toHaveLength(1);
    expect(patches[0]).toContain(`+++ b/${own}.txt`);
    expect(patches[0]).not.toContain(`${other}.txt`);
  }
  expect(readdirSync(tempDir)).toEqual([]);
});
