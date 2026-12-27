import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload, type EventPayload, type KnownEventType } from '../event-log/payloads.js';
import { spentUsdOf } from './caps.js';
import { draftOf, money } from './exit-report.js';
import { overheadSummary } from './overhead.js';

/** One entry of `planted-defects.json`. A finding matches it in the same file, from `line` to `end_line`. */
export interface PlantedDefect {
  id: string;
  file: string;
  line: number;
  end_line: number;
}

/** What the event log does not hold: the hidden test's result, or the planted defects and the recorded gh and acli calls. */
export type M3Evidence =
  | { flow: 'E'; hiddenTest: boolean }
  | { flow: 'F'; defects: readonly PlantedDefect[]; outsideCalls: readonly string[] };

export interface M3Pass {
  flow: 'E' | 'F';
  spent: number;
  /** Why the pass failed. Empty when it passed. */
  failures: string[];
  /** The table cells after the pass number. */
  cells: string[];
}

/** The exit limits of the ticket. They stay fixed when a config raises its caps. */
const LIMITS = { E: { usd: 6, minutes: 45 }, F: { usd: 2, minutes: 15 } } as const;

function lastPayload<T extends KnownEventType>(reader: EventLogReadOnly, runId: string, type: T): EventPayload<T> | undefined {
  const row = reader.query('SELECT payload_json FROM events WHERE run_id = ? AND type = ? ORDER BY id DESC LIMIT 1', runId, type)[0];
  return row === undefined ? undefined : readPayload(row, type);
}

/** Grades one ended run in code. Only a finding the filter kept counts as catching a defect. */
export function gradeM3Pass(reader: EventLogReadOnly, runId: string, evidence: M3Evidence): M3Pass {
  const { flow } = evidence;
  const limit = LIMITS[flow];
  const status = String(reader.query('SELECT status FROM runs WHERE run_id = ?', runId)[0]?.status);
  const spent = spentUsdOf(reader, runId);
  const { total_ms } = overheadSummary(reader, runId);
  const draft = draftOf(reader, runId);

  const failures: string[] = [];
  if (status !== 'passed') failures.push(`status ${status}`);
  if (spent >= limit.usd) failures.push(`cost not under ${money(limit.usd)} USD`);
  if (total_ms >= limit.minutes * 60_000) failures.push(`duration not under ${limit.minutes} minutes`);
  const cells = [runId, money(spent), String(total_ms), status];

  if (evidence.flow === 'E') {
    if (draft === 'none') failures.push('no draft PR');
    if (!evidence.hiddenTest) failures.push('hidden test failed');
    cells.push(draft, evidence.hiddenTest ? 'passed' : 'failed');
  } else {
    const kept = (lastPayload(reader, runId, 'review_filter')?.findings ?? []).filter((finding) => finding.decision === 'keep');
    const caught = evidence.defects.filter(({ file, line, end_line }) =>
      kept.some((finding) => finding.file === file && finding.line !== undefined && finding.line >= line && finding.line <= end_line),
    );
    const missed = evidence.defects.filter((defect) => !caught.includes(defect));
    const verdict = lastPayload(reader, runId, 'review')?.outcome ?? 'none';
    const writes = [...evidence.outsideCalls, ...(draft === 'none' ? [] : [`draft PR ${draft}`])];
    if (missed.length > 0) failures.push(`missed ${missed.map((defect) => defect.id).join(', ')}`);
    if (verdict === 'approve' && evidence.defects.length > 0) failures.push('false approve');
    if (writes.length > 0) failures.push(`reached a host: ${writes.join('; ')}`);
    cells.push(`${caught.length}/${evidence.defects.length}`, verdict, String(writes.length));
  }
  return { flow, spent, failures, cells };
}

function table(passes: readonly M3Pass[], headings: readonly string[]): string[] {
  const row = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
  const all = ['Pass', 'Run', 'Cost USD', 'Duration ms', 'Status', ...headings, 'Result'];
  return [
    row(all),
    row(all.map(() => '---')),
    ...passes.map(({ cells, failures }, index) => row([String(index + 1), ...cells, failures.length === 0 ? 'pass' : `failed: ${failures.join(', ')}`])),
    '',
    `${passes.filter(({ failures }) => failures.length === 0).length} of 3 passed.`,
  ];
}

/** Markdown for the M3 exit report, one row per graded pass. */
export function renderM3ExitReport(passes: readonly M3Pass[]): string {
  return [
    '# M3 exit report (FAC-134)',
    '',
    '## Flow E: the bug task',
    '',
    'Limits: under 6.00 USD and 45 minutes.',
    '',
    ...table(passes.filter(({ flow }) => flow === 'E'), ['Draft PR', 'Hidden test']),
    '',
    '## Flow F: the review task',
    '',
    'Limits: under 2.00 USD and 15 minutes.',
    '',
    ...table(passes.filter(({ flow }) => flow === 'F'), ['Defects caught', 'Verdict', 'Host calls']),
    '',
  ].join('\n');
}
