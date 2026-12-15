import { readFileSync } from 'node:fs';
import type { SQLOutputValue } from 'node:sqlite';

import { z } from 'zod';

import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import { testFile, type AcCheck } from '../plan/contract.js';
import { FactoryError } from '../platform/errors.js';
import { openRunFolder } from '../run-folder/folder.js';
import { approvalHash } from '../run-folder/progress.js';
import { planOf } from './step.js';

interface CheckJson {
  item: string;
  ok: boolean;
  note: string | null;
}

interface GateJson {
  id: number | null;
  command: string | null;
  exit_code: number | null;
  timed_out: boolean | null;
  log_path: string | null;
  checks: CheckJson[];
}

interface VerifierJson {
  id: number | null;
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

function wholeNumber(value: SQLOutputValue | undefined): number | null {
  const parsed = z.number().safeParse(value);
  if (parsed.success) return parsed.data;
  const big = z.bigint().safeParse(value);
  return big.success ? Number(big.data) : null;
}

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

function textCell(value: SQLOutputValue | undefined): string | null {
  const parsed = z.string().min(1).safeParse(value);
  return parsed.success ? parsed.data : null;
}

function folderOf(env: NodeJS.ProcessEnv, repo: string | null, ticket: string | null): string | undefined {
  if (repo === null || ticket === null) return undefined;
  try {
    return openRunFolder(env, { repo, ticket }).path;
  } catch (error) {
    if (error instanceof FactoryError) return undefined;
    throw error;
  }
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

function hashMatches(reader: EventLogReadOnly, runId: string, markdown: string): boolean {
  const hash = approvalHash(markdown);
  return reader.query('SELECT plan_hash FROM approvals WHERE run_id = ?', runId)
    .some((row) => z.string().safeParse(row.plan_hash).data === hash);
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
  const slice = planOf(env, repo, ticket);
  if (slice.gap) return { ac_map: [], gaps: slice.gaps };
  const paired = hashMatches(reader, runId, readFileSync(openRunFolder(env, { repo, ticket }).plan.path, 'utf8'));
  return {
    ac_map: slice.rows.map((row, index) => pairedItem(row, slice.entries[index], paired, reached, checks)),
    gaps: paired ? [] : ['hash mismatch'],
  };
}

/** Gate commands, verifier rows, frozen test paths, and the AC-to-test map for one run. Reads only. */
export function readGateEvidence(options: { reader: EventLogReadOnly; runId: string; env: NodeJS.ProcessEnv }): GatePage {
  const { reader, runId, env } = options;
  const run = reader.query('SELECT repo, ticket, status FROM runs WHERE run_id = ?', runId)[0];
  if (run === undefined) return EMPTY;
  const checks = checksByEvent(reader, runId);
  const events = reader.query(
    `SELECT id, type, payload_json FROM events
      WHERE run_id = ? AND type IN ('gate', 'verifier', 'frozen_tests')
      ORDER BY id`,
    runId,
  );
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
        gates.push({
          id,
          command: payload.command,
          exit_code: payload.exit_code,
          timed_out: payload.timed_out,
          log_path: payload.log_path,
          checks: id === null ? [] : checks.get(id) ?? [],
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
