import { describe, expect, test } from 'vitest';

import { L3_BUDGET_SECONDS, runLayer } from '../../scripts/run-layer.js';
import { createFakeDeps } from '../support/fake-deps.js';

function setup(elapsedMs: number, vitestExit = 0, listL3Tests?: () => string[]) {
  const deps = createFakeDeps();
  const printed: string[] = [];
  const vitestArgs: string[][] = [];
  const runVitest = async (args: string[]): Promise<number> => {
    vitestArgs.push(args);
    deps.advance(elapsedMs);
    return vitestExit;
  };
  const run = () =>
    runLayer({
      deps,
      runVitest,
      print: (line) => printed.push(line),
      budgetSeconds: L3_BUDGET_SECONDS,
      listL3Tests,
    });
  return { run, printed, vitestArgs };
}

describe('L3 runner', () => {
  test('runLayer with an injected clock reporting 181 s returns exit 1 and prints "L3 took 181 s, budget 180 s"', async () => {
    const { run, printed } = setup(181_000);

    const result = await run();

    expect(result.exitCode).toBe(1);
    expect(printed.join('\n')).toContain('L3 took 181 s, budget 180 s');
  });

  test('179 s passes and prints the time', async () => {
    const { run, printed } = setup(179_000);

    const result = await run();

    expect(result.exitCode).toBe(0);
    expect(printed.join('\n')).toContain('L3 took 179 s');
  });

  test('runLayer runs only the test/l3/ folder, selected by path and not by title', async () => {
    const { run, vitestArgs } = setup(1_000);

    await run();

    expect(vitestArgs[0]).toEqual(['run', 'test/l3/', '--maxWorkers=3', '--testTimeout=15000']);
  });

  test('an empty test/l3/ fails before vitest starts', async () => {
    const { run, printed, vitestArgs } = setup(1_000, 0, () => []);

    const result = await run();

    expect(result.exitCode).toBe(1);
    expect(printed.join('\n')).toContain('test/l3/ has no test files');
    expect(vitestArgs).toEqual([]);
  });

  test('a failing vitest run fails the layer even when it is within budget', async () => {
    const { run, printed } = setup(0, 1);

    const result = await run();

    expect(result.exitCode).toBe(1);
    expect(printed.join('\n')).toContain('L3 took 0 s');
  });

  test('the L3 budget is 180 s', () => {
    expect(L3_BUDGET_SECONDS).toBe(180);
  });
});
