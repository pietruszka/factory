import { testFile, type AcCheck } from '../plan/contract.js';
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

interface HashedFile {
  path: string;
  sha256: string;
}

export interface StoredTest {
  item: string;
  ok: boolean;
  note: string | null;
}

export type NamedTest =
  | { kind: 'passed' }
  | { kind: 'missing' | 'skipped' | 'failed' | 'error' | 'ambiguous' };

interface AcCheckInput {
  checks: readonly AcCheck[];
  /** `undefined` on flow H: a mapped test is one the repo already has, so there is no hash to compare. */
  frozenFiles: readonly HashedFile[] | undefined;
  presentFiles: readonly HashedFile[];
  /** Rows on the latest test-gate event, including `gates.test` and `gates.test_report`. No event: `undefined`. */
  testRows: readonly StoredTest[] | undefined;
}

/** One row per changed path: deny wins, then allowed paths and frozen test paths pass. No changed path is no rows. */
export function planConformance(input: PlanConformanceInput): VerifierRow[] {
  return [...input.changedPaths].sort().map((path): VerifierRow => {
    if (matchesAnyGlob(path, input.denyPaths)) return { item: path, ok: false, note: 'in deny_paths' };
    if (matchesAnyGlob(path, input.allowedPaths) || input.frozenPaths.includes(path)) return { item: path, ok: true };
    return { item: path, ok: false, note: 'outside allowed_paths' };
  });
}

/** `ref` is the plan's `test` string, `<file>::<name>`. */
export function matchNamedTest(ref: string, rows: readonly StoredTest[]): NamedTest {
  const split = ref.indexOf('::');
  const planFile = split < 0 ? ref : ref.slice(0, split);
  const planName = split < 0 ? '' : ref.slice(split + 2);
  const inFile = (matches: (name: string, file: string) => boolean) =>
    rows.filter((row) => {
      if (row.item === 'gates.test' || row.item === 'gates.test_report') return false;
      const at = row.item.indexOf('::');
      if (at < 0) return false;
      const reportFile = row.item.slice(0, at);
      return (reportFile === planFile || reportFile.endsWith(`/${planFile}`)) && matches(row.item.slice(at + 2), reportFile);
    });
  let hits = inFile((name) => name === planName);
  // Vitest puts the describe titles in the test name and the file in the suite title, which is a second row of one test.
  if (hits.length === 0) hits = inFile((name, file) => name.endsWith(` > ${planName}`) && !name.startsWith(`${file} > `));
  if (hits.length === 0) return { kind: 'missing' };
  if (hits.length > 1) return { kind: 'ambiguous' };
  const note = hits[0]?.note;
  if (note === 'passed' || note === 'failed' || note === 'skipped' || note === 'error') {
    return { kind: note === 'error' ? 'error' : note };
  }
  return { kind: 'missing' };
}

function namedNote(ref: string, kind: Exclude<NamedTest['kind'], 'passed'>): string {
  if (kind === 'skipped') return `${ref} was skipped`;
  if (kind === 'failed') return `${ref} failed`;
  if (kind === 'error') return `${ref} errored`;
  if (kind === 'ambiguous') return `${ref} is ambiguous`;
  return `${ref} is not in the test report`;
}

function acRow(check: AcCheck, input: AcCheckInput): VerifierRow {
  const item = `ac-${check.ac}`;
  if (check.test === undefined) return { item, ok: true, note: 'manual check' };
  const path = testFile(check);
  if (path === undefined) return { item, ok: true, note: 'manual check' };
  const present = input.presentFiles.find((file) => file.path === path);
  if (present === undefined) return { item, ok: false, note: `${path} is missing` };
  if (input.frozenFiles !== undefined) {
    const frozen = input.frozenFiles.find((file) => file.path === path);
    if (frozen === undefined) return { item, ok: false, note: `${path} was not frozen` };
    if (frozen.sha256 !== present.sha256) return { item, ok: false, note: `${path} changed since it was frozen` };
  }
  const testRows = input.testRows;
  if (testRows === undefined || !testRows.some((row) => row.item === 'gates.test_report')) {
    return { item, ok: false, note: 'not verified per test: no test report' };
  }
  const named = matchNamedTest(check.test, testRows);
  if (named.kind === 'passed') return { item, ok: true };
  return { item, ok: false, note: namedNote(check.test, named.kind) };
}

/** One row per criterion. A test row needs its file, the frozen hash (not on flow H), and its named test in the latest report. */
export function acCheck(input: AcCheckInput): VerifierRow[] {
  return input.checks.map((check) => acRow(check, input));
}

interface ReproCheckInput {
  path: string;
  /** The hash stored when the test was seen failing. */
  frozen: string | undefined;
  present: string | undefined;
  /** The single-test run on the final tree. */
  green: { ok: boolean; note: string };
}

/** Flow E only: the reproduction test is the one that was seen failing, and it passes now. */
export function reproCheck({ path, frozen, present, green }: ReproCheckInput): VerifierRow[] {
  const problem =
    frozen === undefined ? `${path} was not frozen` : present === undefined ? `${path} is missing` : frozen === present ? undefined : `${path} changed since it was frozen`;
  return [
    problem === undefined ? { item: 'repro-unchanged', ok: true } : { item: 'repro-unchanged', ok: false, note: problem },
    { item: 'repro-green', ok: green.ok, note: green.note },
  ];
}
