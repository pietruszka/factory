import { join } from 'node:path';

import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import { collectSecretValues, redactText } from '../redaction/redact.js';
import { writeSecureFile } from '../run-folder/files.js';
import { openRunFolder } from '../run-folder/folder.js';

export type GateName = 'lint' | 'typecheck' | 'test' | 'build' | 'e2e';

interface GateCommandOptions {
  cwd: string;
  timeoutMs: number;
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

interface GateResult {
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
}

/** No rows is `inspected_nothing` and not ok; otherwise the gate passes only when every row is ok. */
export function judgeGate(rows: readonly CheckRow[]): GateJudgement {
  if (rows.length === 0) return { status: 'inspected_nothing', ok: false };
  const ok = rows.every((row) => row.ok);
  return ok ? { status: 'pass', ok: true } : { status: 'fail', ok: false };
}

/** Runs one gate command, writes its redacted log, then stores one `gate` event and one check row. */
export async function runGate(options: RunGateOptions): Promise<GateResult> {
  const { env, deps, log, reader, repo, ticket, runId, gate, command } = options;
  const startedAt = deps.now();
  const ran = await options.run(command, { cwd: options.cwd, timeoutMs: options.timeoutMs });
  const output = redactText(ran.output, collectSecretValues(env));
  const note = ran.timedOut ? `timeout after ${options.timeoutMs} ms` : `exit ${ran.exitCode ?? 127}`;
  const row: CheckRow = { item: `gates.${gate}`, ok: !ran.timedOut && ran.exitCode === 0, note };
  const judgement = judgeGate([row]);

  const prior = Number(
    reader.query(
      "SELECT COUNT(*) AS n FROM check_rows c JOIN events e ON e.id = c.event_id WHERE e.run_id = ? AND e.type = 'gate' AND c.gate = ?",
      runId,
      gate,
    )[0]?.n ?? 0,
  );
  const logPath = `evidence/gates/${gate}-${prior + 1}.log`;
  writeSecureFile(join(openRunFolder(env, { repo, ticket }).require(), logPath), output);
  const { id } = log.appendEvent({
    run_id: runId,
    type: 'gate',
    started_at: deps.toIso(startedAt),
    ended_at: deps.toIso(deps.now()),
    status: judgement.ok ? 'ok' : 'failed',
    payload: { command, exit_code: ran.exitCode, timed_out: ran.timedOut, log_path: logPath },
  });
  log.appendCheckRows(id, [{ gate, item: row.item, ok: row.ok, note }]);
  return { gate, status: judgement.status, ok: judgement.ok, rows: [row], note, output };
}
