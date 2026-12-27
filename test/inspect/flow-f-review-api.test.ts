import { writeFileSync } from 'node:fs';
import { afterEach, expect, test } from 'vitest';

import { openEventLog, openEventLogReadOnly } from '../../src/event-log/open.js';
import { readRun } from '../../src/inspect/read.js';
import { readStep } from '../../src/inspect/step.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createRunFolder } from '../../src/run-folder/create.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { eventLogSandbox, runInput, track } from '../support/event-log.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { cleanupStatusTest, pointEnvAt } from '../support/status.js';

const REPO = 'example-frontend';
const PR = 'https://github.com/example-org/example-frontend/pull/42';
const DRAFT = `# Review draft: ${PR}\n\n## Findings\n\nNone.\n`;
const FINDINGS = [
  { severity: 'blocking' as const, file: 'src/list.ts', line: 42, text: 'First.', decision: 'keep' as const, reason: 'Seen.' },
  { severity: 'minor' as const, file: 'src/list.ts', line: 999, text: 'Second.', decision: 'drop' as const, reason: 'no such line' },
];

afterEach(() => {
  cleanupStatusTest();
});

async function seed(options: { flow?: string; payload?: string; draft?: boolean; filterStep?: boolean; json?: string }) {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  const log = track(openEventLog({ env: sb.env, deps: createFakeDeps() }));
  log.insertRun(runInput({ run_id: 'run-1', repo: REPO, ticket: PR, flow: options.flow ?? 'F', status: 'passed' }));
  createRunFolder({ env: sb.env, repo: REPO, ticket: PR });
  const folder = openRunFolder(sb.env, { repo: REPO, ticket: PR }).run('run-1');
  folder.create();
  writeFileSync(folder.pullRequest.path, JSON.stringify({ url: PR, number: 42, ticketKey: 'FE-123' }));
  if (options.draft !== false) writeFileSync(folder.review.path, DRAFT);
  if (options.json !== undefined) writeFileSync(folder.reviewJson.path, options.json);
  log.upsertStep({ run_id: 'run-1', step: 'review-1', attempt: 1, role: 'reviewer', status: 'done', started_at: '2026-03-01T00:00:00.000Z' });
  if (options.filterStep !== false) {
    log.upsertStep({ run_id: 'run-1', step: 'filter-1', attempt: 1, role: 'filter', status: 'done', started_at: '2026-03-01T00:01:00.000Z' });
  }
  log.appendEvent({ run_id: 'run-1', type: 'review_filter', payload: { findings: FINDINGS } });
  log.close();
  if (options.payload !== undefined) {
    const { DatabaseSync } = await import('node:sqlite');
    const { resolveFactoryPaths } = await import('../../src/platform/paths.js');
    const db = new DatabaseSync(resolveFactoryPaths(sb.env).dbPath);
    db.exec('DROP TRIGGER IF EXISTS events_no_update');
    db.prepare("UPDATE events SET payload_json = ? WHERE type = 'review_filter'").run(options.payload);
    db.close();
  }
  const reader = openEventLogReadOnly({ env: sb.env });
  const step = (name: string) => readStep({ reader, env: sb.env, runId: 'run-1', step: name, attempt: '1' }).step;
  const run = async () => (await readRun({
    reader, env: sb.env, runId: 'run-1', processTable: createFakeProcessTable(),
    nowIso: '2026-03-01T00:02:00.000Z', nowMs: Date.parse('2026-03-01T00:02:00.000Z'),
  })).run;
  return { step, run };
}

test('filter-1 returns every finding with its decision, and review-1 names the filter step', async () => {
  const { step, run } = await seed({});
  expect(step('filter-1')?.filter_outputs).toEqual({ gap: null, findings: FINDINGS });
  expect(step('review-1')?.review_outputs?.filter_step).toBe('filter-1');
  expect((await run())?.review).toMatchObject({ text: DRAFT, ticket: 'FE-123', pr_number: 42, dropped: 1, filtered: true });
});

test('a missing review.md is null, and a skipped filter has no step to link', async () => {
  const { step, run } = await seed({ draft: false, filterStep: false });
  expect((await run())?.review).toMatchObject({ text: null, filtered: false });
  expect(step('review-1')?.review_outputs?.filter_step).toBeNull();
});

test('a malformed review_filter payload is a gap', async () => {
  const { step, run } = await seed({ payload: '{"findings":[{"decision":"maybe"}]}' });
  expect(step('filter-1')?.filter_outputs).toEqual({ gap: 'malformed', findings: [] });
  expect((await run())?.review?.dropped).toBeNull();
});

test('review.json is returned when valid and null when not', async () => {
  const draft = { url: PR, ticket: 'FE-123', headSha: 'abc1234', outcome: 'approve', problems: [], criteria: [], gates: [], findings: [] };
  const valid = await seed({ json: JSON.stringify(draft) });
  expect((await valid.run())?.review?.draft).toEqual(draft);
  cleanupStatusTest();
  const broken = await seed({ json: '{"url":1}' });
  expect((await broken.run())?.review).toMatchObject({ draft: null, text: DRAFT });
});

test('a run that is not flow F has no review', async () => {
  const { run } = await seed({ flow: 'A' });
  expect((await run())?.review).toBeNull();
});
