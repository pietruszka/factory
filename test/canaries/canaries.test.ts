import { afterEach, describe, expect, test } from 'vitest';

import { cleanupRunStateTest } from '../support/run-state.js';
import { explorerCanary } from './explorer.js';
import { mockupCanary } from './mockup.js';
import { roleCanaries } from './roles.js';
import { runCanaries } from './suite.js';

afterEach(cleanupRunStateTest);

// Each canary builds its own repo and worktree, which can pass the 5 s default on a slow runner.
describe('gate canaries', { timeout: 30_000 }, () => {
  test('every canary is caught, the catch rate is printed and no model CLI starts', async () => {
    const lines: string[] = [];
    const commands: string[] = [];

    await runCanaries([...roleCanaries({ commands }), mockupCanary(), explorerCanary()], (line) => {
      lines.push(line);
      console.log(line);
    });

    expect(lines).toEqual([
      'canary reviewer edits a file: caught',
      'canary builder edits a protected glob: caught',
      'canary planner edits code: caught',
      'canary todo-v2 differs from its mockup: caught',
      'canary explorer sees a count that stays 0: caught',
      'canary catch rate 5/5',
    ]);
    // The fake worker is a node script, so node is the only program the three role steps start. The mockup and
    // explorer canaries start none: no browser and no model CLI.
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

  test('a raised pixel threshold lets the pale heading pass, which is reported as missed and fails the suite', async () => {
    const lines: string[] = [];

    const suite = runCanaries([mockupCanary(0.5)], (line) => lines.push(line));

    await expect(suite).rejects.toThrow('canary missed: todo-v2 differs from its mockup');
    expect(lines).toEqual(['canary todo-v2 differs from its mockup: missed', 'canary catch rate 0/1']);
  });

  test('a page where the count does go up is not reported as broken, which is a miss and fails the suite', async () => {
    const lines: string[] = [];

    const suite = runCanaries([explorerCanary(1)], (line) => lines.push(line));

    await expect(suite).rejects.toThrow('canary missed: explorer sees a count that stays 0');
    expect(lines).toEqual(['canary explorer sees a count that stays 0: missed', 'canary catch rate 0/1']);
  });
});
