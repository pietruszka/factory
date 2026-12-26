import { describe, expect, test } from 'vitest';

import { openEventLog, openEventLogReadOnly } from '../../src/event-log/open.js';
import { transition } from '../../src/run-state/transition.js';
import { parseEnvelope } from '../support/cli-harness.js';
import { errorOf, PASS, query, RED, runFile, status, TEST_ONE, useFlowE, WRITE } from '../support/flow-e.js';

const NEXT =
  'Add more information to FE-123: the exact steps, the data and the expected result. Abandon it with factory abandon FE-123, then start again with factory plan FE-123. factory plan FE-123 --replace does both.';

const { requests, commands, cli, run, resume, deps, editConfig } = useFlowE();

const statuses = () => query("SELECT status FROM events WHERE type = 'run_status' ORDER BY id").map((row) => row.status);
const writes = () => requests.filter((request) => request.stepId === 'write_repro');
const reproEvents = () =>
  query("SELECT payload_json FROM events WHERE type = 'repro' ORDER BY id").map((row): unknown => JSON.parse(String(row.payload_json)));

describe('the reproduce step', () => {
  test('a failing test moves the run to building and stores the attempt', async () => {
    await run({ write_repro: WRITE }, { testOne: [RED] });

    expect(statuses().slice(-3)).toEqual(['reproducing', 'building', 'needs_human']);
    expect(commands).toEqual(['npm run typecheck', TEST_ONE]);
    expect(runFile('evidence/repro/attempt-1.txt')).toBe(
      `command: ${TEST_ONE}\nexit code: 1\nresult: the named test failed\n\n${RED.output}`,
    );
    expect(reproEvents()).toEqual([
      {
        attempt: 1,
        ok: true,
        exit_code: 1,
        test: 'src/todos.test.ts::ticks only the chosen todo',
        result: 'the named test failed',
        path: 'evidence/repro/attempt-1.txt',
      },
    ]);
  });

  test('a test that passes three times ends cannot_reproduce, and status asks for more information', async () => {
    const ran = await run({ write_repro: WRITE }, {});

    expect(ran.exitCode).toBe(1);
    expect(errorOf(ran)).toMatchObject({
      code: 'cannot_reproduce',
      message: 'The bug in FE-123 was not reproduced in 3 attempts. The last one: the test did not fail.',
      next: NEXT,
    });
    expect(status()).toBe('cannot_reproduce');
    expect(statuses()).not.toContain('building');
    const report = runFile('report.md');
    for (const n of [1, 2, 3]) {
      expect(report).toContain(`- Attempt ${n}: not reproduced, the test did not fail (\`evidence/repro/attempt-${n}.txt\`)\n`);
    }
    expect(report).toContain(NEXT);
    expect(writes()).toHaveLength(3);
    expect(writes()[0]?.prompt).not.toContain('previous attempt');
    expect(writes()[1]?.prompt).toContain('The previous attempt did not reproduce the bug: the test did not fail.');

    const shown = await cli(['status', 'FE-123']);
    expect((parseEnvelope(shown).data as { rows: unknown[] }).rows[0]).toMatchObject({ status: 'cannot_reproduce', next: NEXT });

    const again = await resume({ write_repro: WRITE }, {});
    expect(errorOf(again)).toMatchObject({ code: 'cannot_reproduce' });
    expect(writes()).toHaveLength(3);
  });

  test('a test that does not compile is not a reproduction and the next attempt starts', async () => {
    await run(
      { write_repro: WRITE },
      { testOne: [RED], typecheck: [{ exitCode: 2, output: 'error TS2304', timedOut: false }, PASS] },
    );

    expect(commands).toEqual(['npm run typecheck', 'npm run typecheck', TEST_ONE]);
    expect(reproEvents()).toMatchObject([
      { attempt: 1, ok: false, exit_code: 2, result: 'the typecheck gate failed' },
      { attempt: 2, ok: true, exit_code: 1 },
    ]);
    expect(runFile('evidence/repro/attempt-1.txt')).toContain('error TS2304');
    expect(statuses()).toContain('building');
  });

  test('a file that cannot be loaded is not a reproduction', async () => {
    const output = " FAIL  src/todos.test.ts [ src/todos.test.ts ]\nError: Cannot find module './nope'\n";
    const ran = await run({ write_repro: WRITE }, { testOne: [{ exitCode: 1, output, timedOut: false }] });

    expect(errorOf(ran)).toMatchObject({ code: 'cannot_reproduce' });
    expect(reproEvents()).toMatchObject([{ ok: false }, { ok: false }, { ok: false }]);
  });

  test('a step that edits a source file ends breach and names the file', async () => {
    const ran = await run({ write_repro: { edits: [{ path: 'src/todos.ts', content: 'export {};\n' }], costUsd: 0.5 } }, {});

    expect(ran.exitCode).toBe(3);
    expect(errorOf(ran)).toMatchObject({
      code: 'repro_breach',
      message: 'The write_repro step for FE-123 stopped as breach. It changed src/todos.ts.',
    });
    expect(status()).toBe('breach');
    expect(commands).toEqual([]);
  });

  test('a cost that reaches the $6 cap stops as budget', async () => {
    const ran = await run({ write_repro: { ...WRITE, costUsd: 6 } }, {});

    expect(ran.exitCode).toBe(1);
    expect(errorOf(ran)).toMatchObject({ code: 'repro_stopped' });
    expect(status()).toBe('budget');
  });

  test('minutes used up by the last test run stop as timeout', async () => {
    const ran = await run({ write_repro: WRITE }, (command) => {
      commands.push(command);
      if (commands.length === 6) deps().advance(46 * 60_000);
      return Promise.resolve(PASS);
    });

    expect(errorOf(ran)).toMatchObject({ code: 'repro_stopped' });
    expect(status()).toBe('timeout');
  });

  test('a resume after a confirmed failure does not write or run the test again', async () => {
    await run({ write_repro: WRITE }, { testOne: [RED] });
    expect(status()).toBe('needs_human');

    await resume({ write_repro: WRITE }, { testOne: [RED] });

    expect(reproEvents()).toHaveLength(1);
    expect(requests.map((request) => request.stepId)).toEqual(['write_repro', 'build', 'build']);
  });

  test('a run that stopped between the write and the test run only runs the test on resume', async () => {
    await run({ write_repro: WRITE }, () => Promise.reject(new Error('the process died')));
    expect(reproEvents()).toEqual([]);
    const log = openEventLog({ env: process.env, deps: deps() });
    const reader = openEventLogReadOnly({ env: process.env });
    transition({ env: process.env, deps: deps(), log, reader }, String(query('SELECT run_id FROM runs')[0]?.run_id), 'killed');
    reader.close();
    log.close();

    await resume({ write_repro: WRITE }, { testOne: [RED] });

    expect(requests.map((request) => request.stepId)).toEqual(['write_repro', 'build']);
    expect(reproEvents()).toMatchObject([{ attempt: 1, ok: true }]);
  });

  test('a repo config with no gates.test_one stops before any worker starts', async () => {
    editConfig((text) => text.replace(/^ {2}test_one: .*\n/m, ''));

    const ran = await run({ write_repro: WRITE }, {});

    expect(errorOf(ran)).toMatchObject({ code: 'test_one_missing', where: 'gates.test_one' });
    expect(status()).toBe('needs_human');
    expect(writes()).toEqual([]);
  });
});
