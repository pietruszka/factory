import type { EventLogReadOnly } from '../event-log/open.js';
import { matchesAnyGlob } from '../write-scope/glob.js';

interface VerifierRow {
  item: string;
  ok: boolean;
  note?: string;
}

interface PlanConformanceInput {
  changedPaths: readonly string[];
  allowedPaths: readonly string[];
  denyPaths: readonly string[];
  frozenPaths: readonly string[];
}

interface CriterionCheck {
  ac: number;
  test?: string;
  manual?: string;
}

interface HashedFile {
  path: string;
  sha256: string;
}

interface AcCheckInput {
  checks: readonly CriterionCheck[];
  frozenFiles: readonly HashedFile[];
  presentFiles: readonly HashedFile[];
  gatesTestPassed: boolean;
}

/** One row per changed path: deny wins, then allowed paths and frozen test paths pass. No changed path is no rows. */
export function planConformance(input: PlanConformanceInput): VerifierRow[] {
  return [...input.changedPaths].sort().map((path): VerifierRow => {
    if (matchesAnyGlob(path, input.denyPaths)) return { item: path, ok: false, note: 'in deny_paths' };
    if (matchesAnyGlob(path, input.allowedPaths) || input.frozenPaths.includes(path)) return { item: path, ok: true };
    return { item: path, ok: false, note: 'outside allowed_paths' };
  });
}

function acRow(check: CriterionCheck, input: AcCheckInput): VerifierRow {
  const item = `ac-${check.ac}`;
  if (check.test === undefined) return { item, ok: true, note: 'manual check' };
  const splitAt = check.test.indexOf('::');
  const path = splitAt < 0 ? check.test : check.test.slice(0, splitAt);
  const present = input.presentFiles.find((file) => file.path === path);
  if (present === undefined) return { item, ok: false, note: `${path} is missing` };
  const frozen = input.frozenFiles.find((file) => file.path === path);
  if (frozen === undefined) return { item, ok: false, note: `${path} was not frozen` };
  if (frozen.sha256 !== present.sha256) return { item, ok: false, note: `${path} changed since it was frozen` };
  // shortcut: the stored evidence is one row for the whole test command, not one per test; use a per-test reporter when one exists.
  if (!input.gatesTestPassed) return { item, ok: false, note: 'gates.test did not pass' };
  return { item, ok: true };
}

/** One row per criterion. A test row needs its file, the frozen hash, and a passing test gate; a manual row cannot be checked by code. */
export function acCheck(input: AcCheckInput): VerifierRow[] {
  return input.checks.map((check) => acRow(check, input));
}

/** Whether the latest stored `gates.test` row of the run is ok. No row is false. */
export function latestGatesTestOk(reader: EventLogReadOnly, runId: string): boolean {
  const row = reader.query(
    "SELECT c.ok AS ok FROM check_rows c JOIN events e ON e.id = c.event_id WHERE e.run_id = ? AND e.type = 'gate' AND c.gate = 'test' AND c.item = 'gates.test' ORDER BY c.id DESC LIMIT 1",
    runId,
  )[0];
  return row !== undefined && Number(row.ok) === 1;
}
