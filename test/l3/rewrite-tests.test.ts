import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, test } from 'vitest';

import type { GateRunner } from '../../src/gates/gate.js';
import type { WorkerScenario } from '../support/fake-worker.js';
import { BUG_PLAN, errorOf, PASS, query, RED, runFile, status, useFlowE, WRITE } from '../support/flow-e.js';

const REPRO = { path: 'src/todos.test.ts', sha256: 'ec9f8aad09a99e574393cd73be7952489fa85de897ed3a83b1e24062ca417e6f', kind: 'repro' };
const OLD = { path: 'src/other.test.ts', sha256: 'f33277f740eba4988ad7679711c2eab4ee690980dde6b34042b17e012c32be49' };
const NEW = { path: 'src/other.test.ts', sha256: '903c213c78579b8c044547a43d4d09bff6fbfea43c3e3a132bf1cdaf7ee3b8b8' };
const FROM = ['--from', 'write_tests'];
const REPORT =
  '<testsuites><testcase name="ticks only the chosen todo" file="src/todos.test.ts"/><testcase name="other" file="src/other.test.ts"/></testsuites>';

const writes = (content: string): WorkerScenario => ({ edits: [{ path: 'src/other.test.ts', content }], costUsd: 0 });
const REWRITE = writes('// a better test\n');
const FIX: WorkerScenario = {
  edits: [{ path: 'src/todos.ts', content: 'export const fixed = 1;\n' }],
  costUsd: 0,
  final: { json: { root_cause: 'The toggle compared the index and not the id.' } },
};

const { requests, run, resume, approvePlan } = useFlowE();

const steps = () => requests.map((request) => request.stepId);
const frozen = () => (JSON.parse(runFile('frozen-tests.json')) as { files: unknown[] }).files;

/** Every gate passes, and the report names both tests. */
const gates: GateRunner = (command, { cwd }) => {
  if (command.startsWith('npm test')) {
    mkdirSync(join(cwd, 'coverage'), { recursive: true });
    writeFileSync(join(cwd, 'coverage/junit.xml'), REPORT);
  }
  return Promise.resolve(PASS);
};

/** A run whose tests are frozen and whose build then stopped. */
beforeEach(async () => {
  const content = (BUG_PLAN.edits?.[0]?.content ?? '').replace(
    'test: "src/todos.test.ts::ticks only the chosen todo"\nrepro:',
    'test: "src/other.test.ts::other"\nrepro:',
  );
  await approvePlan({ edits: [{ path: 'plan.md', content }], costUsd: 0 });
  await run({ write_repro: WRITE, write_tests: writes('// another test\n') }, { testOne: [RED] });
  expect(status()).toBe('needs_human');
  expect(frozen()).toEqual([REPRO, OLD]);
  requests.length = 0;
});

describe('factory resume --from write_tests', () => {
  test('accepts the rewritten test and keeps the reproduction hash', async () => {
    const resumed = await resume({ write_tests: REWRITE, build: FIX }, gates, FROM);

    expect(resumed.exitCode, resumed.stdout).toBe(0);
    expect(steps()).toEqual(['write_tests', 'build', 'review-1']);
    expect(frozen()).toEqual([REPRO, NEW]);
  });
});
