import type { SQLOutputValue } from 'node:sqlite';

import { z } from 'zod';

import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';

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

interface GatePage {
  schema_version: 1;
  gates: GateJson[];
  verifiers: VerifierJson[];
  frozen_paths: string[];
}

const EMPTY: GatePage = { schema_version: 1, gates: [], verifiers: [], frozen_paths: [] };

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

/** Gate commands, verifier rows, and frozen test paths for one run. Reads only. */
export function readGateEvidence(options: { reader: EventLogReadOnly; runId: string }): GatePage {
  const { reader, runId } = options;
  const run = reader.query('SELECT run_id FROM runs WHERE run_id = ?', runId)[0];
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
  return { schema_version: 1, gates, verifiers, frozen_paths: frozenPaths };
}
