import { describe, expect, test } from 'vitest';

import type { WorkerScenario } from '../support/fake-worker.js';
import { BUG_PLAN, errorOf, PASS, query, RED, runFile, status, TEST_ONE, useFlowE, WRITE } from '../support/flow-e.js';

const CAUSE = 'The toggle compared the index and not the id.';
const EDIT: WorkerScenario = { edits: [{ path: 'src/todos.ts', content: 'export const fixed = 1;\n' }], costUsd: 0.5 };
const FIX: WorkerScenario = { ...EDIT, final: { json: { root_cause: CAUSE } } };
const REPRO_SHA = 'ec9f8aad09a99e574393cd73be7952489fa85de897ed3a83b1e24062ca417e6f';
const FAILED = { exitCode: 1, output: 'another test failed\n', timedOut: false };

const { requests, run, resume, approvePlan, editConfig, hostCalls } = useFlowE();

const steps = () => requests.map((request) => request.stepId);
const promptOf = (stepId: string) => requests.find((request) => request.stepId === stepId)?.prompt;
const reproRows = () => query("SELECT gate, item, ok, note FROM check_rows WHERE gate = 'repro' ORDER BY id");
const frozen = () => JSON.parse(runFile('frozen-tests.json')) as unknown;
const planWith = (from: string, to: string): WorkerScenario => {
  const content = BUG_PLAN.edits?.[0]?.content ?? '';
  expect(content).toContain(from);
  return { edits: [{ path: 'plan.md', content: content.replace(from, to) }], costUsd: 0 };
};

describe('freezing the reproduction and fixing the bug', () => {
  test('a fix that passes everything freezes the test, stores both rows and opens the pull request', async () => {
    const ran = await run({ write_repro: WRITE, build: FIX }, { testOne: [RED, PASS] });

    expect(ran.exitCode, ran.stdout).toBe(0);
    expect(status()).toBe('passed');
    expect(frozen()).toEqual({ files: [{ path: 'src/todos.test.ts', sha256: REPRO_SHA, kind: 'repro' }] });
    expect(reproRows()).toEqual([
      { gate: 'repro', item: 'repro-unchanged', ok: 1, note: null },
      { gate: 'repro', item: 'repro-green', ok: 1, note: 'exit 0' },
    ]);
    expect(runFile('evidence/repro/verify-1.txt')).toBe(`command: ${TEST_ONE}\nexit code: 0\nresult: the test passed\n\n`);
    expect(steps()).toEqual(['write_repro', 'build', 'review-1']);
    expect(promptOf('build')).toContain('Frozen tests (read-only, make them pass): src/todos.test.ts.');
    expect(promptOf('build')).toMatch(/Its failing output is in .*\/evidence\/repro\/attempt-1\.txt\./);
    expect(promptOf('review-1')).toContain('The reproduction test src/todos.test.ts::ticks only the chosen todo failed before the change');
    expect(hostCalls().map((call) => call.method)).toEqual(['push', 'openDraftPr']);
  });

  test.each<[string, WorkerScenario]>([
    ['edits', { edits: [{ path: 'src/todos.test.ts', content: '// weaker\n' }], costUsd: 0.5 }],
    ['deletes', { deletes: ['src/todos.test.ts'], costUsd: 0.5 }],
  ])('a build step that %s the reproduction test ends breach and names the file', async (_, build) => {
    const ran = await run({ write_repro: WRITE, build }, { testOne: [RED] });

    expect(ran.exitCode).toBe(3);
    expect(errorOf(ran)).toMatchObject({
      code: 'build_breach',
      message: 'The build step for FE-123 stopped as breach. It changed src/todos.test.ts.',
    });
    expect(status()).toBe('breach');
  });

  test('another failing test stops the run after two fix loops and opens no pull request', async () => {
    const ran = await run({ write_repro: WRITE, build: FIX, 'fix-1': FIX, 'fix-2': FIX }, { testOne: [RED, PASS], test: [FAILED] });

    expect(errorOf(ran)).toMatchObject({ code: 'gates_failed' });
    expect(status()).toBe('needs_human');
    expect(steps()).toEqual(['write_repro', 'build', 'fix-1', 'fix-2']);
    expect(hostCalls()).toEqual([]);
  });

  test('a reproduction test that still fails goes back to the builder with its output', async () => {
    const ran = await run({ write_repro: WRITE, build: FIX, 'verify-fix-1': FIX }, { testOne: [RED, RED, PASS] });

    expect(ran.exitCode, ran.stdout).toBe(0);
    expect(reproRows().map((row) => [row.item, row.ok, row.note])).toEqual([
      ['repro-unchanged', 1, null],
      ['repro-green', 0, 'exit 1'],
      ['repro-unchanged', 1, null],
      ['repro-green', 1, 'exit 0'],
    ]);
    expect(steps()).toEqual(['write_repro', 'build', 'verify-fix-1', 'review-1']);
    expect(promptOf('verify-fix-1')).toContain(`Verifier repro failed.\nrepro-green: exit 1\nOutput:\n${RED.output}`);
    expect(runFile('evidence/repro/verify-2.txt')).toContain('exit code: 0');
  });

  test('a run whose gates.test_one was removed stops in verifying without a fix step', async () => {
    await run({ write_repro: WRITE, build: FIX }, { testOne: [RED], test: [FAILED] });
    expect(steps()).toEqual(['write_repro', 'build', 'fix-1']);
    editConfig((text) => text.replace(/^ {2}test_one: .*\n/m, ''));

    const resumed = await resume({ 'fix-1': FIX }, {});

    expect(errorOf(resumed)).toMatchObject({ code: 'verify_failed', where: 'gates.test_one' });
    expect(steps()).toEqual(['write_repro', 'build', 'fix-1']);
  });

  test('a criterion in another file is still written and frozen next to the reproduction', async () => {
    await approvePlan(planWith('test: "src/todos.test.ts::ticks only the chosen todo"\nrepro:', 'test: "src/other.test.ts::other"\nrepro:'));
    const other = { edits: [{ path: 'src/other.test.ts', content: '// another test\n' }], costUsd: 0 };

    await run({ write_repro: WRITE, write_tests: other }, { testOne: [RED] });

    expect(steps().slice(-3)).toEqual(['write_repro', 'write_tests', 'build']);
    expect(promptOf('write_tests')).not.toContain('todos.test.ts');
    expect(frozen()).toEqual({
      files: [
        { path: 'src/todos.test.ts', sha256: REPRO_SHA, kind: 'repro' },
        { path: 'src/other.test.ts', sha256: 'f33277f740eba4988ad7679711c2eab4ee690980dde6b34042b17e012c32be49' },
      ],
    });
  });

  test('a criterion with another test in the same file is asked for in write_repro', async () => {
    await approvePlan(planWith('test: "src/todos.test.ts::ticks only the chosen todo"\nrepro:', 'test: "src/todos.test.ts::other"\nrepro:'));

    await run({ write_repro: WRITE }, { testOne: [RED] });

    expect(promptOf('write_repro')).toContain('Also write these acceptance tests in the same file. The file is frozen afterwards.\ncriterion 1: src/todos.test.ts::other');
    expect(steps()).not.toContain('write_tests');
  });

  test('the pull request of a passed run shows the root cause and the regression test', async () => {
    await run({ write_repro: WRITE, build: FIX }, { testOne: [RED, PASS] });

    const opened = hostCalls().find((call) => call.method === 'openDraftPr')?.args as { title: string; body: string };
    expect(opened.title).toBe('fix(FE-123): Example summary');
    expect(opened.body).toContain(`## Root cause\n\n${CAUSE}\n\n## Regression test\n\n\`src/todos.test.ts::ticks only the chosen todo\`\n`);
    expect(opened.body).toContain('- Before the fix: failed on the base commit (exit 1, attempt 1)\n- With the fix: passes now (exit 0)\n');
    expect(opened.body).toContain('| 1 | src/todos.test.ts::ticks only the chosen todo | met | met |');
    const report = runFile('report.md');
    expect(report).toContain(`## Root cause\n\n${CAUSE}\n`);
    for (const path of ['plan.md', 'plan.approved', 'evidence/diff.patch', 'report.md']) {
      expect(report).toContain(`- \`${path}\` (required): present`);
      expect(runFile(path)).not.toBe('');
    }
    expect(status()).toBe('passed');
  });

  test.each<[string, WorkerScenario, string]>([
    ['no root_cause', { ...EDIT, final: { json: { done: true } } }, 'root_cause is missing'],
    ['an empty root_cause', { ...EDIT, final: { json: { root_cause: ' ' } } }, 'root_cause must be one paragraph of 1 to 600 characters with no line break'],
    ['a line break', { ...EDIT, final: { json: { root_cause: 'a\nb' } } }, 'root_cause must be one paragraph of 1 to 600 characters with no line break'],
    ['601 characters', { ...EDIT, final: { json: { root_cause: 'x'.repeat(601) } } }, 'root_cause must be one paragraph of 1 to 600 characters with no line break'],
  ])('a build reply with %s goes back once and then stops the run', async (_, build, problem) => {
    const ran = await run({ write_repro: WRITE, build }, { testOne: [RED, PASS] });

    expect(ran.exitCode).toBe(1);
    expect(errorOf(ran)).toMatchObject({
      code: 'root_cause_missing',
      message: `The build step for FE-123 gave no root cause: ${problem}.`,
      where: 'root_cause',
    });
    expect(status()).toBe('needs_human');
    expect(steps()).toEqual(['write_repro', 'build', 'build']);
    expect(requests.at(-1)?.prompt).toContain(`Your previous reply could not be parsed: ${problem}`);
    expect(hostCalls()).toEqual([]);

    const resumed = await resume({ build: FIX }, { testOne: [PASS] });
    expect(resumed.exitCode, resumed.stdout).toBe(0);
    expect(status()).toBe('passed');
  });
});
