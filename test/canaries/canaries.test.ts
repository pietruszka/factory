import { afterEach, describe, expect, test } from 'vitest';

import { cleanupRunStateTest } from '../support/run-state.js';
import { roleCanaries } from './roles.js';
import { runCanaries } from './suite.js';

afterEach(cleanupRunStateTest);

// Each canary builds its own repo and worktree, which can pass the 5 s default on a slow runner.
describe('gate canaries', { timeout: 30_000 }, () => {
  test('every canary is caught, the catch rate is printed and no model CLI starts', async () => {
    const lines: string[] = [];
    const commands: string[] = [];

    await runCanaries(roleCanaries({ commands }), (line) => {
      lines.push(line);
      console.log(line);
    });

    expect(lines).toEqual([
      'canary reviewer edits a file: caught',
      'canary builder edits a protected glob: caught',
      'canary planner edits code: caught',
      'canary catch rate 3/3',
    ]);
    // The fake worker is a node script, so node is the only program the three steps start.
    expect(commands).toEqual([process.execPath, process.execPath, process.execPath]);
  });

  test('a disabled protected-glob check is reported as missed and fails the suite', async () => {
    const lines: string[] = [];

    const suite = runCanaries(roleCanaries({ weaken: { protected_globs: [] } }), (line) => lines.push(line));

    await expect(suite).rejects.toThrow('canary missed: builder edits a protected glob');
    expect(lines).toEqual([
      'canary reviewer edits a file: caught',
      'canary builder edits a protected glob: missed',
      'canary planner edits code: caught',
      'canary catch rate 2/3',
    ]);
  });
});
