import { readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import { collectSecretValues, redactText } from '../redaction/redact.js';
import { writeSecureFile } from '../run-folder/files.js';
import { openRunFolder } from '../run-folder/folder.js';
import type { RunStateContext } from '../run-state/context.js';
import { assertNotKilled } from '../run-state/transition.js';
import { junitRows, readJunitReport } from './junit.js';

export type GateName = 'lint' | 'typecheck' | 'test' | 'build' | 'e2e';

interface GateCommandOptions {
  cwd: string;
  timeoutMs: number;
  /** Called once the command runs. When it throws, the command is killed and the call rejects. */
  onStart?: (child: { pid: number; startTime: string }) => void;
}

interface GateRun {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
}

export type GateRunner = (command: string, options: GateCommandOptions) => Promise<GateRun>;

interface CheckRow {
  item: string;
  ok: boolean;
  note?: string;
}

interface GateJudgement {
  status: 'pass' | 'fail' | 'inspected_nothing';
  ok: boolean;
}

export interface GateResult {
  gate: GateName;
  status: 'pass' | 'fail' | 'inspected_nothing';
  ok: boolean;
  rows: readonly CheckRow[];
  note: string;
  output: string;
}

interface RunGateOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  log: EventLog;
  reader: EventLogReadOnly;
  repo: string;
  ticket: string;
  runId: string;
  gate: GateName;
  command: string;
  cwd: string;
  timeoutMs: number;
  run: GateRunner;
  /** JUnit file relative to `cwd`. Only the test gate reads it. */
  reportPath?: string | null;
}

/** No rows is `inspected_nothing` and not ok; otherwise the gate passes only when every row is ok. */
export function judgeGate(rows: readonly CheckRow[]): GateJudgement {
  if (rows.length === 0) return { status: 'inspected_nothing', ok: false };
  const ok = rows.every((row) => row.ok);
  return ok ? { status: 'pass', ok: true } : { status: 'fail', ok: false };
}

const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() === true;

/** Readable report: copy the xml, then the sentinel and one row per stored name. Anything else: no extra rows. */
function reportRows(cwd: string, reportPath: string, xmlPath: string): CheckRow[] {
  const full = join(cwd, reportPath);
  let text: string;
  try {
    if (!isFile(full)) return [];
    text = readFileSync(full, 'utf8');
  } catch {
    return [];
  }
  writeSecureFile(xmlPath, text);
  const report = readJunitReport(text);
  if (!report.parsed) return [];
  return [{ item: 'gates.test_report', ok: true, note: 'parsed' }, ...junitRows(report.cases)];
}

/**
 * Runs one command with a `processes` row while it runs, so `factory kill` can stop it. On a killed run nothing is
 * started, and a command that the kill or `factory abandon` stopped throws `run_killed` instead of counting as a failed check.
 */
export async function runRecorded(
  { context, runId, step, run }: { context: RunStateContext; runId: string; step: string; run: GateRunner },
  command: string,
  options: Pick<GateCommandOptions, 'cwd' | 'timeoutMs'>,
): Promise<GateRun> {
  assertNotKilled(context, runId);
  let row: { id: number } | undefined;
  try {
    const ran = await run(command, {
      ...options,
      onStart: ({ pid, startTime }) => {
        row = context.log.appendProcess({ run_id: runId, step, pid, command, start_time: startTime });
      },
    });
    assertNotKilled(context, runId);
    return ran;
  } finally {
    if (row !== undefined) context.log.endProcess(row.id);
  }
}

/** Runs one gate command, writes its redacted log, then stores one `gate` event and its check rows. */
export async function runGate(options: RunGateOptions): Promise<GateResult> {
  const { env, deps, log, reader, repo, ticket, runId, gate, command } = options;
  const startedAt = deps.now();
  const report = gate === 'test' && options.reportPath ? options.reportPath : undefined;
  // A report of an earlier run must not count when this command writes none.
  if (report !== undefined && isFile(join(options.cwd, report))) rmSync(join(options.cwd, report));
  const ran = await runRecorded(
    { context: { env, deps, log, reader }, runId, step: `gates.${gate}`, run: options.run },
    command,
    { cwd: options.cwd, timeoutMs: options.timeoutMs },
  );
  const output = redactText(ran.output, collectSecretValues(env));
  const note = ran.timedOut ? `timeout after ${options.timeoutMs} ms` : `exit ${ran.exitCode ?? 127}`;
  const row: CheckRow = { item: `gates.${gate}`, ok: !ran.timedOut && ran.exitCode === 0, note };
  const judgement = judgeGate([row]);

  // n counts gates.<name> rows only, so per-test rows do not rename the next log.
  const prior = Number(
    reader.query(
      "SELECT COUNT(*) AS n FROM check_rows c JOIN events e ON e.id = c.event_id WHERE e.run_id = ? AND e.type = 'gate' AND c.gate = ? AND c.item = ?",
      runId,
      gate,
      `gates.${gate}`,
    )[0]?.n ?? 0,
  );
  const logName = `${gate}-${prior + 1}.log`;
  const logPath = `runs/${runId}/evidence/gates/${logName}`;
  const scoped = openRunFolder(env, { repo, ticket }).run(runId);
  scoped.require();
  writeSecureFile(join(scoped.gates.dir, logName), output);
  const extra = report === undefined ? [] : reportRows(options.cwd, report, join(scoped.gates.dir, `${gate}-${prior + 1}.xml`));
  const { id } = log.appendEvent({
    run_id: runId,
    type: 'gate',
    started_at: deps.toIso(startedAt),
    ended_at: deps.toIso(deps.now()),
    status: judgement.ok ? 'ok' : 'failed',
    payload: { command, exit_code: ran.exitCode, timed_out: ran.timedOut, log_path: logPath },
  });
  log.appendCheckRows(id, [row, ...extra].map((entry) => ({ gate, item: entry.item, ok: entry.ok, note: entry.note })));
  return { gate, status: judgement.status, ok: judgement.ok, rows: [row, ...extra], note, output };
}
