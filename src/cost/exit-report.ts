import type { SQLOutputValue } from 'node:sqlite';

import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import { jsonFinite, jsonText } from '../platform/json.js';
import { spentUsdOf } from './caps.js';
import { overheadSummary } from './overhead.js';

const NFR13 =
  'Mid-step cap enforcement is deferred. Cursor agent is started with --output-format stream-json and usage is read from the terminal result event, so a mid-step dollar cap cannot fire.';
const NFR18 =
  'Orchestrator time excludes model steps, gate commands and waiting in awaiting_approval. Startup is preflight plus worktree creation and excludes install. Limits: 30000 ms, 5 percent of duration, startup 20000 ms.';

export function money(value: number): string {
  return value.toFixed(2);
}

function asNumber(value: SQLOutputValue | undefined): number {
  return jsonFinite.safeParse(value).data ?? 0;
}

export function draftOf(reader: EventLogReadOnly, runId: string): string {
  const row = reader.query(
    'SELECT payload_json FROM events WHERE run_id = ? AND type = ? ORDER BY id DESC LIMIT 1',
    runId,
    'draft_pr',
  )[0];
  if (row === undefined || !jsonText.safeParse(row.payload_json).success) return 'none';
  return String(readPayload(row, 'draft_pr').number);
}

/** Markdown for the M2 exit report. `smoke` is the OpenCode line, for example `not run`. */
export function renderM2ExitReport(reader: EventLogReadOnly, options: { smoke: string }): string {
  const rows = reader.query('SELECT run_id, status, cap_usd_effective FROM runs ORDER BY started_at, run_id').map((row) => {
    const runId = String(row.run_id);
    const summary = overheadSummary(reader, runId);
    const spent = spentUsdOf(reader, runId);
    const cap = asNumber(row.cap_usd_effective);
    return {
      runId,
      status: String(row.status),
      spent,
      cap,
      overshoot: spent > cap ? spent - cap : 0,
      summary,
      draft: draftOf(reader, runId),
    };
  });
  return [
    '# M2 exit report (FAC-81)',
    '',
    '## Runs',
    '',
    '| Run | Cost USD | Duration ms | Status | Draft PR |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map((row) => `| ${row.runId} | ${money(row.spent)} | ${row.summary.total_ms} | ${row.status} | ${row.draft} |`),
    '',
    '## NFR-13',
    '',
    NFR13,
    '',
    '| Run | Cap USD | Spent USD | Overshoot USD |',
    '| --- | --- | --- | --- |',
    ...rows.map((row) => `| ${row.runId} | ${money(row.cap)} | ${money(row.spent)} | ${money(row.overshoot)} |`),
    '',
    'Cursor agent streams usage: no',
    '',
    '## NFR-18',
    '',
    NFR18,
    '',
    '| Run | Total ms | Orchestrator ms | Startup ms | Result |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map(
      (row) => `| ${row.runId} | ${row.summary.total_ms} | ${row.summary.orchestrator_ms} | ${row.summary.startup_ms} | ${row.summary.nfr18} |`,
    ),
    '',
    '## OpenCode smoke (M2-13)',
    '',
    options.smoke,
    '',
  ].join('\n');
}
