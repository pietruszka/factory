import type { SQLOutputValue } from 'node:sqlite';

import { z } from 'zod';

import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import { testFile, type AcCheck } from '../plan/contract.js';
import { folderOf } from '../run-folder/step-artifacts.js';
import { readPlanApproval } from '../run-state/approval.js';
import { planOf } from './step.js';
import { textCell, wholeNumber } from './sql-cells.js';

interface CheckJson {
  item: string;
  ok: boolean;
  note: string | null;
}

interface GateJson {
  id: number | null;
  /** The gates run again from the first one after each fix. Starts at 1. */
  round: number;
  started_at: string | null;
  ended_at: string | null;
  command: string | null;
  exit_code: number | null;
  timed_out: boolean | null;
  log_path: string | null;
  checks: CheckJson[];
}

interface VerifierJson {
  id: number | null;
  round: number;
  verifier: string | null;
  status: string | null;
  checks: CheckJson[];
}

type AcResult = 'pass' | 'fail' | 'manual' | 'no row' | 'not run yet' | 'not verified per test';

interface AcMapItem {
  ac: number;
  text: string;
  check: string | null;
  path: string | null;
  manual: boolean;
  result: AcResult;
  note: string | null;
}

interface GatePage {
  schema_version: 1;
  gates: GateJson[];
  verifiers: VerifierJson[];
  frozen_paths: string[];
  ac_map: AcMapItem[];
  gaps: string[];
}

const EMPTY: GatePage = { schema_version: 1, gates: [], verifiers: [], frozen_paths: [], ac_map: [], gaps: [] };

const REACHED = new Set(['verifying', 'reviewing', 'opening_pr', 'passed']);

function storedOk(value: SQLOutputValue | undefined): boolean {
  const parsed = z.number().safeParse(value);
  if (parsed.success) return parsed.data === 1;
  const big = z.bigint().safeParse(value);
  return big.success && big.data === 1n;
}

function noteOf(value: SQLOutputValue | undefined): string | null {
  const parsed = z.string().safeParse(value);
  return parsed.success ? parsed.data : null;
}

function checksByEvent(reader: EventLogReadOnly, runId: string): Map<number, CheckJson[]> {
  const grouped = new Map<number, CheckJson[]>();
  const rows = reader.query(
    `SELECT c.event_id AS event_id, c.item AS item, c.ok AS ok, c.note AS note
       FROM check_rows c
       JOIN events e ON e.id = c.event_id
      WHERE e.run_id = ? AND e.type IN ('gate', 'verifier')
      ORDER BY c.id`,
    runId,
  );
  for (const row of rows) {
    const eventId = wholeNumber(row.event_id);
    const item = z.string().min(1).safeParse(row.item);
    if (eventId === null || !item.success) continue;
    const check: CheckJson = { item: item.data, ok: storedOk(row.ok), note: noteOf(row.note) };
    const list = grouped.get(eventId);
    if (list === undefined) grouped.set(eventId, [check]);
    else list.push(check);
  }
  return grouped;
}

function reachedVerifying(status: string | null, reader: EventLogReadOnly, runId: string): boolean {
  if (status !== null && REACHED.has(status)) return true;
  const rows = reader.query(
    `SELECT payload_json FROM events WHERE run_id = ? AND type = 'run_status' ORDER BY id`,
    runId,
  );
  for (const row of rows) {
    try {
      if (REACHED.has(readPayload(row, 'run_status').to)) return true;
    } catch {
      // A payload that does not parse is not evidence the run reached verifying.
    }
  }
  return false;
}

function latestAcChecks(verifiers: readonly VerifierJson[]): CheckJson[] {
  for (let index = verifiers.length - 1; index >= 0; index -= 1) {
    const verifier = verifiers[index];
    if (verifier !== undefined && verifier.verifier === 'ac_check') return verifier.checks;
  }
  return [];
}

function judge(ac: number, manual: boolean, reached: boolean, checks: readonly CheckJson[]): Pick<AcMapItem, 'result' | 'note'> {
  if (!reached) return { result: 'not run yet', note: null };
  if (manual) return { result: 'manual', note: null };
  const check = checks.find((row) => row.item === `ac-${ac}`);
  if (check === undefined) return { result: 'no row', note: null };
  if (check.ok) return { result: 'pass', note: null };
  if (check.note === 'not verified per test: no test report') return { result: 'not verified per test', note: check.note };
  return { result: 'fail', note: check.note };
}

function pairedItem(
  row: { ac: number; text: string; check: string },
  entry: AcCheck | undefined,
  paired: boolean,
  reached: boolean,
  checks: readonly CheckJson[],
): AcMapItem {
  const manual = paired && entry?.manual !== undefined;
  const judged = judge(row.ac, manual, reached, checks);
  return {
    ac: row.ac,
    text: row.text,
    check: paired && row.check !== '' ? row.check : null,
    path: paired && entry !== undefined ? testFile(entry) ?? null : null,
    manual,
    result: judged.result,
    note: judged.note,
  };
}

function acMapOf(
  env: NodeJS.ProcessEnv,
  reader: EventLogReadOnly,
  runId: string,
  repo: string | null,
  ticket: string | null,
  status: string | null,
  verifiers: readonly VerifierJson[],
) {
  const checks = latestAcChecks(verifiers);
  const reached = reachedVerifying(status, reader, runId);
  const folder = folderOf(env, repo, ticket);
  if (repo === null || ticket === null || folder === undefined) {
    return { ac_map: [], gaps: ['plan.md missing', 'pack.json missing'] };
  }
  const slice = planOf(env, repo, ticket, runId);
  if (slice.gap) return { ac_map: [], gaps: slice.gaps };
  const paired = readPlanApproval({ env, reader, repo, ticket, runId }).hashMatches();
  return {
    ac_map: slice.rows.map((row, index) => pairedItem(row, slice.entries[index], paired, reached, checks)),
    gaps: paired ? [] : ['hash mismatch'],
  };
}

/** Numbers the rounds of events that come in order. A name that comes back starts the next round. */
function roundCounter(): (name: string) => number {
  let round = 1;
  const seen = new Set<string>();
  return (name) => {
    if (seen.has(name)) {
      round += 1;
      seen.clear();
    }
    seen.add(name);
    return round;
  };
}

/** Gate commands, verifier rows, frozen test paths, and the AC-to-test map for one run. Reads only. */
export function readGateEvidence(options: { reader: EventLogReadOnly; runId: string; env: NodeJS.ProcessEnv }): GatePage {
  const { reader, runId, env } = options;
  const run = reader.query('SELECT repo, ticket, status FROM runs WHERE run_id = ?', runId)[0];
  if (run === undefined) return EMPTY;
  const checks = checksByEvent(reader, runId);
  const events = reader.query(
    `SELECT id, type, started_at, ended_at, payload_json FROM events
      WHERE run_id = ? AND type IN ('gate', 'verifier', 'frozen_tests')
      ORDER BY id`,
    runId,
  );
  const gateRound = roundCounter();
  const verifierRound = roundCounter();
  const gates: GateJson[] = [];
  const verifiers: VerifierJson[] = [];
  const frozenPaths: string[] = [];
  const seenPaths = new Set<string>();
  for (const event of events) {
    const id = wholeNumber(event.id);
    const type = z.string().safeParse(event.type);
    if (!type.success) continue;
    if (type.data === 'gate') {
      try {
        const payload = readPayload(event, 'gate');
        const rows = id === null ? [] : checks.get(id) ?? [];
        gates.push({
          id,
          round: gateRound(rows.find((row) => row.item.startsWith('gates.'))?.item ?? payload.command),
          started_at: textCell(event.started_at),
          ended_at: textCell(event.ended_at),
          command: payload.command,
          exit_code: payload.exit_code,
          timed_out: payload.timed_out,
          log_path: payload.log_path,
          checks: rows,
        });
      } catch {
        // A bad gate payload stays out, the same way a bad mark stays out.
      }
      continue;
    }
    if (type.data === 'verifier') {
      try {
        const payload = readPayload(event, 'verifier');
        verifiers.push({
          id,
          round: verifierRound(payload.verifier),
          verifier: payload.verifier,
          status: payload.status,
          checks: id === null ? [] : checks.get(id) ?? [],
        });
      } catch {
        // A bad verifier payload stays out, the same way a bad mark stays out.
      }
      continue;
    }
    try {
      const payload = readPayload(event, 'frozen_tests');
      for (const file of payload.files) {
        if (seenPaths.has(file.path)) continue;
        seenPaths.add(file.path);
        frozenPaths.push(file.path);
      }
    } catch {
      // A bad frozen_tests payload contributes no path.
    }
  }
  const map = acMapOf(env, reader, runId, textCell(run.repo), textCell(run.ticket), textCell(run.status), verifiers);
  return { schema_version: 1, gates, verifiers, frozen_paths: frozenPaths, ac_map: map.ac_map, gaps: map.gaps };
}
