import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createOutcomeCommand } from '../../src/cli/outcome.js';
import { canPassFromReport } from '../../src/run-folder/report.js';
import { StatusDocumentSchema } from '../../src/status/list-runs.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { DAY, MINUTE, retentionFixture, type RetentionFixture } from '../support/retention.js';
import { cleanupStatusTest } from '../support/status.js';

afterEach(cleanupStatusTest);

const WHEN = '2026-01-01T10:00:00.000Z';
const RECORDED = 'Recorded accepted_with_edits (style) for FE-123 (run run-1).';
const STATUS_NEXT = 'factory status FE-123';
const TOKEN = 'ghp_EXAMPLE_NOT_A_REAL_TOKEN';
const REDACTED_NOTE = 'kept [REDACTED] kept';
const OUTCOME_LIST = 'accepted, accepted_with_edits, rejected, abandoned';
const REASON_LIST = 'style, tests, behaviour, scope, incomplete, superseded';
const WITH_EDITS = ['FE-123', 'accepted_with_edits', '--reason', 'style'];

function outcomeRegistered(fx: RetentionFixture, args: string[]): Promise<CliRun> {
  return runCapture(['outcome', ...args], { cwd: fx.repo.path });
}

function outcomeInjected(fx: RetentionFixture, args: string[]): Promise<CliRun> {
  return runCapture(['outcome', ...args], {
    cwd: fx.repo.path,
    commands: { outcome: createOutcomeCommand({ deps: fx.deps }) },
  });
}

const outcomeRows = (fx: RetentionFixture) =>
  fx.reader.query('SELECT run_id, outcome, reason, note, recorded_at FROM outcomes ORDER BY id');

function perRun(runFolder: string, runId = 'run-1'): string {
  const folder = join(runFolder, 'runs', runId);
  mkdirSync(join(folder, 'evidence'), { recursive: true });
  for (const name of ['plan.md', 'plan.approved', 'report.md', 'evidence/diff.patch']) {
    const src = join(runFolder, name);
    if (!existsSync(src)) continue;
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), readFileSync(src));
  }
  return folder;
}

const reportOf = (runFolder: string): string => readFileSync(join(runFolder, 'report.md'), 'utf8');

const statusRows = (run: CliRun) => StatusDocumentSchema.parse(parseEnvelope(run).data).rows;

describe('factory outcome', () => {
  test('an ended run records accepted_with_edits and style', async () => {
    const fx = retentionFixture();
    const seeded = fx.seed({ runId: 'run-1', ticket: 'FE-123' });
    const folder = perRun(seeded.runFolder);

    const run = await outcomeInjected(fx, WITH_EDITS);

    expect(run.exitCode, run.stderr).toBe(0);
    expect(run.stdout).toBe(`${RECORDED}\nNext: ${STATUS_NEXT}\n`);
    expect(outcomeRows(fx)).toEqual([
      { run_id: 'run-1', outcome: 'accepted_with_edits', reason: 'style', note: null, recorded_at: WHEN },
    ]);
    expect(reportOf(folder)).toContain(
      [
        '## Outcome',
        '',
        '- **Outcome:** accepted_with_edits',
        '- **Reason:** style',
        `- **Recorded at:** ${WHEN}`,
      ].join('\n'),
    );
    expect(reportOf(folder)).toContain('## Artifacts');
    expect(canPassFromReport(folder)).toBe(true);
  });

  test('an unknown outcome is refused and lists the allowed outcomes', async () => {
    const fx = retentionFixture();

    const run = await outcomeRegistered(fx, ['FE-123', 'nope', '--json']);

    const envelope = parseEnvelope(run);
    expect(run.exitCode).toBe(2);
    expect(envelope).toMatchObject({ ok: false, command: 'outcome', next_command: null });
    expect(envelope.errors[0]).toEqual({
      code: 'outcome_invalid',
      message: `The outcome "nope" is not one of: ${OUTCOME_LIST}.`,
      where: 'outcome',
      next: `Pass one of: ${OUTCOME_LIST}.`,
    });
    expect(outcomeRows(fx)).toEqual([]);
  });

  test('an unknown reason is refused and lists the allowed reasons', async () => {
    const fx = retentionFixture();

    const run = await outcomeRegistered(fx, ['FE-123', 'rejected', '--reason', 'nope', '--json']);

    const envelope = parseEnvelope(run);
    expect(run.exitCode).toBe(2);
    expect(envelope.errors[0]).toEqual({
      code: 'reason_invalid',
      message: `The reason "nope" is not one of: ${REASON_LIST}.`,
      where: 'reason',
      next: `Pass --reason with one of: ${REASON_LIST}.`,
    });
    expect(outcomeRows(fx)).toEqual([]);
  });

  test('a missing or blank reason is refused for rejected', async () => {
    const fx = retentionFixture();

    const missing = await outcomeRegistered(fx, ['FE-123', 'rejected', '--json']);
    const blank = await outcomeRegistered(fx, ['FE-123', 'rejected', '--reason', '   ', '--json']);

    for (const run of [missing, blank]) {
      expect(run.exitCode).toBe(2);
      expect(parseEnvelope(run).errors[0]).toEqual({
        code: 'reason_required',
        message: `The outcome "rejected" needs --reason. Pass one of: ${REASON_LIST}.`,
        where: 'reason',
        next: `Pass --reason with one of: ${REASON_LIST}.`,
      });
    }
    expect(outcomeRows(fx)).toEqual([]);
  });

  test('an active run is refused and nothing is recorded', async () => {
    const fx = retentionFixture();
    fx.seed({ runId: 'run-old', ticket: 'FE-123' });
    fx.seed({ runId: 'run-1', ticket: 'FE-123', status: 'building', worktree: false });

    const run = await outcomeInjected(fx, ['FE-123', 'abandoned', '--reason', 'superseded', '--json']);

    expect(run.exitCode).toBe(2);
    expect(parseEnvelope(run).errors[0]).toEqual({
      code: 'run_not_ended',
      message: 'Run run-1 of FE-123 has not ended (it is building). Nothing was recorded.',
      where: 'runs.status (run-1)',
      next: 'Wait until the run has left its phase, then run `factory outcome FE-123 <outcome>` again.',
    });
    expect(outcomeRows(fx)).toEqual([]);
    expect(fx.reader.query("SELECT run_id, status FROM runs WHERE run_id IN ('run-old', 'run-1') ORDER BY run_id")).toEqual([
      { run_id: 'run-1', status: 'building' },
      { run_id: 'run-old', status: 'passed' },
    ]);
  });

  test('factory status shows the latest outcome and the log keeps both', async () => {
    const fx = retentionFixture();
    const seeded = fx.seed({ runId: 'run-1', ticket: 'FE-123' });
    perRun(seeded.runFolder);

    const first = await outcomeInjected(fx, ['FE-123', 'rejected', '--reason', 'tests']);
    const second = await outcomeInjected(fx, WITH_EDITS);
    const text = await runCapture(['status', 'FE-123'], { cwd: fx.sb.tmp });
    const json = await runCapture(['status', 'FE-123', '--json'], { cwd: fx.sb.tmp });
    const all = await runCapture(['status'], { cwd: fx.sb.tmp });
    const allJson = await runCapture(['status', '--json'], { cwd: fx.sb.tmp });

    for (const run of [first, second, text, json, all, allJson]) expect(run.exitCode, run.stderr).toBe(0);
    expect(outcomeRows(fx)).toEqual([
      { run_id: 'run-1', outcome: 'rejected', reason: 'tests', note: null, recorded_at: WHEN },
      { run_id: 'run-1', outcome: 'accepted_with_edits', reason: 'style', note: null, recorded_at: WHEN },
    ]);
    expect(text.stdout).toContain('FE-123  outcome: accepted_with_edits (style)');
    expect(text.stdout).toContain('LAST EVENT');
    expect(text.stdout).not.toContain('OUTCOME');
    const row = statusRows(json).find((item) => item.run_id === 'run-1');
    expect(row).toMatchObject({ outcome: 'accepted_with_edits', outcome_reason: 'style' });
    expect(all.stdout).not.toContain('outcome:');
    expect(statusRows(allJson).find((item) => item.run_id === 'run-1')).not.toHaveProperty('outcome');
  });

  test('an abandoned outcome older than 7 days is cleaned through the command', async () => {
    const fx = retentionFixture();
    const seeded = fx.seed({ runId: 'run-1', ticket: 'FE-123', status: 'killed' });
    perRun(seeded.runFolder);

    const recorded = await outcomeInjected(fx, ['FE-123', 'abandoned', '--reason', 'superseded']);
    fx.deps.advance(7 * DAY + MINUTE);
    const cleaned = await fx.cleanCli();

    expect(recorded.exitCode, recorded.stderr).toBe(0);
    expect(cleaned.exitCode, cleaned.stderr).toBe(0);
    expect(existsSync(seeded.worktree)).toBe(false);
    expect(fx.codeHost.calls).toEqual([]);
    expect(outcomeRows(fx)).toEqual([
      { run_id: 'run-1', outcome: 'abandoned', reason: 'superseded', note: null, recorded_at: WHEN },
    ]);
  });

  test('a note with a token-shaped literal is stored redacted', async () => {
    const fx = retentionFixture();
    const seeded = fx.seed({ runId: 'run-1', ticket: 'FE-123' });
    const folder = perRun(seeded.runFolder);

    const run = await outcomeInjected(fx, ['FE-123', 'rejected', '--reason', 'style', '--note', `kept ${TOKEN} kept`]);

    expect(run.exitCode, run.stderr).toBe(0);
    expect(outcomeRows(fx)[0]?.note).toBe(REDACTED_NOTE);
    expect(run.stdout).not.toContain(TOKEN);
    expect(reportOf(folder)).toContain(`- **Note:** ${REDACTED_NOTE}`);
    expect(reportOf(folder)).not.toContain(TOKEN);
  });

  test('--json data has outcome, reason and run id in that order', async () => {
    const fx = retentionFixture();
    const seeded = fx.seed({ runId: 'run-1', ticket: 'FE-123' });
    perRun(seeded.runFolder);

    const run = await outcomeInjected(fx, [...WITH_EDITS, '--json']);

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(0);
    expect(JSON.stringify(envelope.data)).toBe(
      '{"outcome":"accepted_with_edits","reason":"style","run_id":"run-1","note":null}',
    );
    expect(envelope).toMatchObject({
      command: 'outcome',
      ok: true,
      exit_code: 0,
      message: RECORDED,
      next_command: STATUS_NEXT,
    });
    expect(envelope.errors).toEqual([]);
  });

  test('accepted records no reason and a blank note stores nothing', async () => {
    const fx = retentionFixture();
    const seeded = fx.seed({ runId: 'run-1', ticket: 'FE-123' });
    perRun(seeded.runFolder);

    const run = await outcomeInjected(fx, ['FE-123', 'accepted', '--note', '   ']);
    const status = await runCapture(['status', 'FE-123'], { cwd: fx.sb.tmp });

    expect(run.exitCode, run.stderr).toBe(0);
    expect(run.stdout).toBe('Recorded accepted for FE-123 (run run-1).\nNext: factory status FE-123\n');
    expect(outcomeRows(fx)).toEqual([
      { run_id: 'run-1', outcome: 'accepted', reason: null, note: null, recorded_at: WHEN },
    ]);
    expect(status.stdout).toContain('FE-123  outcome: accepted');
    expect(status.stdout).not.toContain('outcome: accepted (');
  });

  test('accepted may include a listed reason', async () => {
    const fx = retentionFixture();
    const seeded = fx.seed({ runId: 'run-1', ticket: 'FE-123' });
    perRun(seeded.runFolder);

    const run = await outcomeInjected(fx, ['FE-123', 'accepted', '--reason', 'style']);

    expect(run.exitCode, run.stderr).toBe(0);
    expect(run.stdout).toBe('Recorded accepted (style) for FE-123 (run run-1).\nNext: factory status FE-123\n');
    expect(outcomeRows(fx)[0]?.reason).toBe('style');
  });

  test('a missing run folder still records the outcome', async () => {
    const fx = retentionFixture();
    const seeded = fx.seed({ runId: 'run-1', ticket: 'FE-123' });
    rmSync(seeded.runFolder, { recursive: true, force: true });

    const run = await outcomeInjected(fx, WITH_EDITS);

    expect(run.exitCode, run.stderr).toBe(0);
    expect(run.stdout).toBe(`${RECORDED} The run folder is gone, so report.md was not rewritten.\nNext: ${STATUS_NEXT}\n`);
    expect(outcomeRows(fx)).toEqual([
      { run_id: 'run-1', outcome: 'accepted_with_edits', reason: 'style', note: null, recorded_at: WHEN },
    ]);
    expect(existsSync(seeded.runFolder)).toBe(false);
  });
});
