import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';

import { openRunFolder } from '../../src/run-folder/folder.js';
import { cleanupTempHomes, makeTempHome } from '../support/temp-home.js';

afterEach(cleanupTempHomes);

const ARTIFACTS = [
  'plan.md',
  'plan.approved',
  'ticket.json',
  'context/pack.json',
  'evidence/diff.patch',
  'evidence/gates/test-1.log',
  'review.md',
  'report.md',
  'frozen-tests.json',
] as const;

function sandbox() {
  const tmp = makeTempHome();
  const home = join(tmp, 'factory-home');
  const env = { HOME: tmp, FACTORY_HOME: home };
  const folder = openRunFolder(env, { repo: 'example-frontend', ticket: 'FE-123' });
  folder.create();
  return { env, folder };
}

function plant(root: string, runId: string): void {
  for (const name of ARTIFACTS) {
    const path = join(root, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, `${runId} ${name}\n`);
  }
}

test('two runs of FE-123 keep separate plan, approval, ticket, pack, diff, gates, review, report and freeze', () => {
  const { folder } = sandbox();
  const first = folder.run('run_0001');
  const second = folder.run('run_0002');
  first.create();
  second.create();
  plant(first.path, 'run_0001');
  plant(second.path, 'run_0002');

  for (const name of ARTIFACTS) {
    expect(readFileSync(join(first.path, name), 'utf8')).toBe(`run_0001 ${name}\n`);
    expect(readFileSync(join(second.path, name), 'utf8')).toBe(`run_0002 ${name}\n`);
  }
  expect(first.plan.read()).toBe('run_0001 plan.md\n');
  expect(second.plan.read()).toBe('run_0002 plan.md\n');
  expect(first.planApproved.read()).toBe('run_0001 plan.approved\n');
  expect(second.ticket.path).toBe(join(second.path, 'ticket.json'));
  expect(first.pack.path).toBe(join(first.path, 'context', 'pack.json'));
  expect(second.diff.path).toBe(join(second.path, 'evidence', 'diff.patch'));
  expect(first.gates.dir).toBe(join(first.path, 'evidence', 'gates'));
  expect(second.review.path).toBe(join(second.path, 'review.md'));
  expect(first.report.path).toBe(join(first.path, 'report.md'));
  expect(second.frozenTests.path).toBe(join(second.path, 'frozen-tests.json'));
});

test('ticket-root leftovers are ignored', () => {
  const { folder } = sandbox();
  const scoped = folder.run('run_0001');
  scoped.create();
  plant(scoped.path, 'run_0001');
  plant(folder.path, 'leftover');

  expect(scoped.plan.read()).toBe('run_0001 plan.md\n');
  expect(scoped.planApproved.read()).toBe('run_0001 plan.approved\n');
  expect(readFileSync(scoped.ticket.path, 'utf8')).toBe('run_0001 ticket.json\n');
  expect(readFileSync(scoped.pack.path, 'utf8')).toBe('run_0001 context/pack.json\n');
  expect(readFileSync(scoped.diff.path, 'utf8')).toBe('run_0001 evidence/diff.patch\n');
  expect(readFileSync(join(scoped.gates.dir, 'test-1.log'), 'utf8')).toBe('run_0001 evidence/gates/test-1.log\n');
  expect(readFileSync(scoped.review.path, 'utf8')).toBe('run_0001 review.md\n');
  expect(readFileSync(scoped.report.path, 'utf8')).toBe('run_0001 report.md\n');
  expect(readFileSync(scoped.frozenTests.path, 'utf8')).toBe('run_0001 frozen-tests.json\n');
  expect(readFileSync(join(folder.path, 'plan.md'), 'utf8')).toBe('leftover plan.md\n');
});
