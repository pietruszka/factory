import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SQLOutputValue } from 'node:sqlite';

import { z } from 'zod';

import { runHistoryOfRows } from '../event-log/history.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import { isPhase } from '../event-log/schema.js';
import { changesCode, inPart, parseStepName, stepName } from '../event-log/step-id.js';
import { readContextPack } from '../plan/context-pack.js';
import { acCheckText, splitPlanFrontMatter, validatePlan, type AcCheck } from '../plan/contract.js';
import { openRunFolder } from '../run-folder/folder.js';
import { isSlug } from '../run-folder/path.js';
import { approvalHash } from '../run-folder/progress.js';
import { folderOf, openStepArtifacts, parseAttempt } from '../run-folder/step-artifacts.js';
import { approvalCurrencyOf, readPlanApproval, type ApprovalFacts, type ApprovalRow } from '../run-state/approval.js';
import { readText } from './read-text.js';
import { grillOutputs, mockupOutputs } from './refine-step.js';
import { textCell } from './sql-cells.js';

interface PlanRow {
  ac: number;
  text: string;
  check: string;
}

interface PlanSlice {
  rows: PlanRow[];
  gap: boolean;
  gaps: string[];
  /** Kept `ac_checks`, same order as `rows`. Empty when `gap` is true. `readStep` does not copy this. */
  entries: AcCheck[];
}

interface PlanOutputs {
  gap: boolean;
  ac_count: number;
  test_count: number;
  manual_count: number;
  /** Full `approvalHash`, or null when `gap`. */
  plan_hash: string | null;
  per_test: 'on' | 'off';
  approval: 'approved' | 'awaiting' | 'changed';
  approved_hash: string | null;
  approver: string | null;
  client: string | null;
  approved_at: string | null;
  /** The run ticket, so the card can name `factory run <ticket>` without a second request. */
  ticket: string | null;
}

interface StepOutputs {
  state: 'running' | 'stopped' | 'no_changes' | null;
  run_status: string | null;
  exit_reason: string | null;
  next_command: string | null;
  pending: string[];
}

interface ReviewFindingJson {
  severity: 'blocking' | 'minor' | null;
  text: string;
  file: string | null;
  line: number | null;
}

interface ReviewCriterionJson {
  ac: number;
  status: 'met' | 'unmet' | 'missing';
}

interface ReviewOutputs {
  gap: 'missing' | 'malformed' | null;
  outcome: 'approve' | 'changes_requested' | null;
  findings: ReviewFindingJson[] | null;
  criteria: ReviewCriterionJson[];
  fix_step: string | null;
  fix_attempt: number | null;
  /** `filter-1` when the run stored a `review_filter` event and has that step. */
  filter_step: string | null;
}

interface FilterOutputs {
  gap: 'missing' | 'malformed' | null;
  findings: {
    decision: 'keep' | 'low_confidence' | 'drop';
    severity: 'blocking' | 'minor';
    file: string | null;
    line: number | null;
    text: string;
    reason: string;
  }[];
}

interface ScopeChange {
  path: string;
  kind: 'added' | 'modified' | 'deleted';
}

interface RunTotal {
  files: number;
  added: number;
  removed: number;
}

interface BuilderOutputs {
  changes: ScopeChange[];
  run_total: RunTotal | null;
}

interface FrozenFileView {
  path: string;
  sha256: string;
}

interface TestOutputs {
  /** Null when no `frozen_tests` event parses. The event has no step, so this is the current list. */
  frozen: FrozenFileView[] | null;
  /** Null when this attempt has no `write_scope` event, or the payload does not parse. */
  files: ScopeChange[] | null;
}

interface PlanMd {
  state: 'ok' | 'missing' | 'unreadable' | 'pending';
  /** Full file text, front matter included, when state is `ok`. Otherwise null. */
  text: string | null;
  /** Raw YAML between the fences, or null when there is no closed front matter. */
  front_matter: string | null;
  /** Markdown after the closing fence. The whole text when `front_matter` is null. */
  body: string | null;
  lines: number | null;
  bytes: number | null;
}

interface StepFiles {
  prompt: string | null;
  diff: string | null;
  plan: PlanRow[];
  /** What the review found that this step answers, or that came after it. Null when that review recorded no findings. */
  review: ReviewFindingJson[] | null;
  gaps: string[];
  plan_md: PlanMd | null;
  plan_outputs: PlanOutputs | null;
  review_outputs: ReviewOutputs | null;
  filter_outputs: FilterOutputs | null;
  builder_outputs: BuilderOutputs | null;
  test_outputs: TestOutputs | null;
  grill_outputs: ReturnType<typeof grillOutputs>;
  mockup_outputs: ReturnType<typeof mockupOutputs>;
  outputs: StepOutputs;
}

const EMPTY_OUTPUTS: StepOutputs = { state: null, run_status: null, exit_reason: null, next_command: null, pending: [] };

interface StepPage {
  schema_version: 1;
  step: StepFiles | null;
}

function planSlice(markdown: string | undefined, pack: ReturnType<typeof readContextPack>): PlanSlice {
  const gaps: string[] = [];
  if (markdown === undefined) gaps.push('plan.md missing');
  if (pack === undefined) gaps.push('pack.json missing');
  if (markdown === undefined || pack === undefined) return { rows: [], gap: true, gaps, entries: [] };
  const verdict = validatePlan({ markdown, criteria: pack.criteria, protectedGlobs: pack.protectedGlobs, flow: pack.flow });
  if (!verdict.ok) return { rows: [], gap: true, gaps: ['plan.md'], entries: [] };
  return {
    rows: verdict.plan.ac_checks.map((entry) => ({
      ac: entry.ac,
      text: pack.criteria.find((item) => item.ac === entry.ac)?.text ?? '',
      check: acCheckText(entry),
    })),
    gap: false,
    gaps: [],
    entries: verdict.plan.ac_checks,
  };
}

export function planOf(env: NodeJS.ProcessEnv, repo: string, ticket: string, runId: string): PlanSlice {
  return planSlice(openRunFolder(env, { repo, ticket }).run(runId).plan.read(), readContextPack({ env, repo, ticket, runId }));
}

const packReport = z.object({
  gates: z.object({
    test_report: z.string().nullable().optional(),
  }).optional(),
});

function perTestOf(packPath: string | undefined): 'on' | 'off' {
  if (packPath === undefined) return 'off';
  const text = readText(packPath);
  if (text === undefined) return 'off';
  try {
    const parsed = packReport.safeParse(JSON.parse(text));
    if (!parsed.success) return 'off';
    const report = parsed.data.gates?.test_report;
    return report !== undefined && report !== null && report !== '' ? 'on' : 'off';
  } catch {
    return 'off';
  }
}

function rowMatching(rows: readonly ApprovalRow[], hash: string | null): ApprovalRow | null {
  if (hash === null) return null;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row !== undefined && row.hash === hash) return row;
  }
  return null;
}

const CARD_APPROVAL = {
  current: 'approved',
  missing: 'awaiting',
  stale: 'changed',
} as const;

function planOutputs(input: {
  env: NodeJS.ProcessEnv;
  reader: EventLogReadOnly;
  runId: string;
  packPath: string | undefined;
  repo: string | null;
  ticket: string | null;
  slice: PlanSlice | undefined;
  /** The same `plan.md` string `plan_md` shows. Ignored when the slice is a gap. */
  markdown: string | undefined;
}): PlanOutputs {
  const gap = input.slice === undefined || input.slice.gap;
  const entries = gap ? [] : input.slice?.entries ?? [];
  const hashed = gap ? undefined : input.markdown;
  const planHash = hashed === undefined ? null : approvalHash(hashed);
  const approval = readPlanApproval({
    env: input.env,
    reader: input.reader,
    repo: input.repo ?? '',
    ticket: input.ticket ?? '',
    runId: input.runId,
  });
  const file: ApprovalFacts | null = input.packPath === undefined ? null : approval.file;
  const rows = approval.rows;
  const currency = approvalCurrencyOf({ planHash: gap ? null : planHash, file, rows });
  const latest = rows.length === 0 ? null : rows[rows.length - 1] ?? null;
  const identity = currency === 'current' ? rowMatching(rows, planHash) : null;
  return {
    gap,
    ac_count: entries.length,
    test_count: entries.filter((entry) => entry.test !== undefined).length,
    manual_count: entries.filter((entry) => entry.manual !== undefined).length,
    plan_hash: gap ? null : planHash,
    per_test: perTestOf(input.packPath),
    approval: CARD_APPROVAL[currency],
    approved_hash: file?.hash ?? (latest === null || latest.hash === '' ? null : latest.hash),
    approver: identity?.approver ?? null,
    client: identity?.client ?? null,
    approved_at: identity?.approved_at ?? null,
    ticket: input.ticket,
  };
}

function numberCell(value: SQLOutputValue | undefined): number | null {
  const asNumber = z.number().finite().safeParse(value);
  if (asNumber.success) return asNumber.data;
  const asBig = z.bigint().safeParse(value);
  return asBig.success ? Number(asBig.data) : null;
}

interface AttemptRow {
  step: string;
  attempt: number;
  status: string;
  exitReason: string | null;
  startedAt: string | null;
}

interface LogEvent {
  type: string;
  status: string | null;
  startedAt: string | null;
  step: string | null;
  attempt: number | null;
  payloadJson: string | null;
}

function pendingOf(step: string): string[] {
  if (step === 'plan') return ['ACs', 'Plan hash', 'Approval'];
  const kind = parseStepName(step)?.kind;
  if (kind === 'review') return ['Verdict', 'Findings'];
  if (kind === 'filter') return ['Findings'];
  if (kind === 'write_tests') return ['Tests'];
  if (changesCode(step)) return ['DIFF', 'SUMMARY'];
  return ['Output'];
}

function attemptsOf(reader: EventLogReadOnly, runId: string): AttemptRow[] {
  return reader.query(
    'SELECT step, attempt, status, exit_reason, started_at FROM steps WHERE run_id = ? ORDER BY rowid',
    runId,
  ).flatMap((row) => {
    const step = textCell(row.step);
    const attempt = numberCell(row.attempt);
    const status = textCell(row.status);
    if (step === null || attempt === null || status === null) return [];
    return [{ step, attempt, status, exitReason: textCell(row.exit_reason), startedAt: textCell(row.started_at) }];
  });
}

function eventsOf(reader: EventLogReadOnly, runId: string): LogEvent[] {
  return reader.query(
    'SELECT type, status, started_at, step, attempt, payload_json FROM events WHERE run_id = ? ORDER BY id',
    runId,
  ).flatMap((row) => {
    const type = textCell(row.type);
    if (type === null) return [];
    const payload = z.string().safeParse(row.payload_json);
    return [{
      type,
      status: textCell(row.status),
      startedAt: textCell(row.started_at),
      step: textCell(row.step),
      attempt: numberCell(row.attempt),
      payloadJson: payload.success ? payload.data : null,
    }];
  });
}

function explaining(events: LogEvent[], runStatus: string | null): LogEvent | undefined {
  if (runStatus === null) return undefined;
  const lastStop = runHistoryOfRows(events).latestStop(runStatus);
  if (lastStop !== undefined) return lastStop;
  if (runStatus === 'killed') return events.filter((event) => event.type === 'killed').at(-1);
  let found: LogEvent | undefined;
  for (const event of events) {
    if (event.type !== 'run_status' || event.payloadJson === null) continue;
    try {
      if (readPayload({ payload_json: event.payloadJson }, 'run_status').to === runStatus) found = event;
    } catch {
      // A payload that does not parse is skipped, so the page still opens.
    }
  }
  return found;
}

function isCurrentStop(rows: AttemptRow[], mine: AttemptRow, event: LogEvent | undefined): boolean {
  if (event?.startedAt == null || mine.startedAt === null) return false;
  if (mine.startedAt > event.startedAt) return false;
  for (const other of rows) {
    if (other.step === mine.step && other.attempt === mine.attempt) continue;
    if (other.startedAt === null) continue;
    const later = other.startedAt > mine.startedAt || (other.startedAt === mine.startedAt && other.attempt > mine.attempt);
    if (later && other.startedAt <= event.startedAt) return false;
  }
  return true;
}

function nextText(event: LogEvent): string | null {
  if (event.payloadJson === null) return null;
  try {
    return readPayload({ payload_json: event.payloadJson }, 'run_stop').next;
  } catch {
    return null;
  }
}

function nextCommand(events: LogEvent[], mine: AttemptRow, rows: AttemptRow[], runStatus: string | null, first: boolean): string | null {
  const start = mine.startedAt;
  if (start === null) return null;
  let nextStart: string | null = null;
  for (const row of rows) {
    if (row.startedAt === null || row.startedAt <= start) continue;
    if (nextStart === null || row.startedAt < nextStart) nextStart = row.startedAt;
  }
  const window = events.filter((event) => {
    if (event.type !== 'run_stop' || event.startedAt === null) return false;
    if (event.startedAt < start) return false;
    return nextStart === null || event.startedAt < nextStart;
  });
  const scan = (list: LogEvent[]): string | null => {
    for (const event of list) {
      const next = nextText(event);
      if (next !== null) return next;
    }
    return null;
  };
  if (first || runStatus === null) return scan(window);
  const matching = window.filter((event) => event.status === runStatus);
  return scan([...matching].reverse()) ?? scan([...window].reverse());
}

// shortcut: a combined diff (`diff --cc`) is not counted, upgrade if evidence/diff.patch can be a merge diff.
function runTotalOf(patch: string | undefined): RunTotal | null {
  if (patch === undefined) return null;
  let files = 0;
  let added = 0;
  let removed = 0;
  let hunk = false;
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      files += 1;
      hunk = false;
      continue;
    }
    if (line.startsWith('@@')) {
      hunk = true;
      continue;
    }
    if (!hunk) continue;
    if (line.startsWith('+')) added += 1;
    else if (line.startsWith('-')) removed += 1;
  }
  return { files, added, removed };
}

function attemptFiles(events: readonly LogEvent[], step: string, attempt: number): ScopeChange[] | null {
  const latest = events.filter((event) => event.type === 'write_scope' && event.step === step && event.attempt === attempt).at(-1);
  if (latest?.payloadJson == null) return null;
  try {
    return readPayload({ payload_json: latest.payloadJson }, 'write_scope').changes.map((change) => ({
      path: change.path,
      kind: change.kind,
    }));
  } catch {
    return null;
  }
}

function scopeChanges(events: readonly LogEvent[], step: string, attempt: number): ScopeChange[] {
  return attemptFiles(events, step, attempt) ?? [];
}

function frozenFiles(events: readonly LogEvent[]): FrozenFileView[] | null {
  const latest = events.filter((event) => event.type === 'frozen_tests').at(-1);
  if (latest?.payloadJson == null) return null;
  try {
    return readPayload({ payload_json: latest.payloadJson }, 'frozen_tests').files.map((file) => ({
      path: file.path,
      sha256: file.sha256,
    }));
  } catch {
    return null;
  }
}

function testOutputs(reader: EventLogReadOnly, runId: string, step: string, attempt: number, state: StepOutputs['state']): TestOutputs | null {
  if (state !== null || parseStepName(step)?.kind !== 'write_tests') return null;
  const events = eventsOf(reader, runId);
  return { frozen: frozenFiles(events), files: attemptFiles(events, step, attempt) };
}

function builderOutputs(input: {
  reader: EventLogReadOnly;
  runId: string;
  step: string;
  attempt: number;
  patch: string | undefined;
}): BuilderOutputs | null {
  if (!changesCode(input.step)) return null;
  const mine = attemptsOf(input.reader, input.runId).find((row) => row.step === input.step && row.attempt === input.attempt);
  if (mine === undefined || mine.status !== 'done') return null;
  const events = eventsOf(input.reader, input.runId);
  if (emptyScope(events, input.step, input.attempt)) return null;
  return { changes: scopeChanges(events, input.step, input.attempt), run_total: runTotalOf(input.patch) };
}

function emptyScope(events: LogEvent[], step: string, attempt: number): boolean {
  const latest = events.filter((event) => event.type === 'write_scope' && event.step === step && event.attempt === attempt).at(-1);
  if (latest?.payloadJson == null) return false;
  try {
    return readPayload({ payload_json: latest.payloadJson }, 'write_scope').changes.length === 0;
  } catch {
    return false;
  }
}

function outputsOf(reader: EventLogReadOnly, runId: string, step: string, attempt: number, runStatus: string | null): StepOutputs {
  const rows = attemptsOf(reader, runId);
  const mine = rows.find((row) => row.step === step && row.attempt === attempt);
  if (mine === undefined) return EMPTY_OUTPUTS;
  const events = eventsOf(reader, runId);
  const phase = runStatus !== null && isPhase(runStatus);
  if (mine.status === 'running' && phase) {
    return { state: 'running', run_status: null, exit_reason: null, next_command: null, pending: pendingOf(step) };
  }
  const current = isCurrentStop(rows, mine, explaining(events, runStatus));
  const stopped = mine.status === 'failed'
    || (mine.status === 'running' && !phase && runStatus !== 'passed')
    || (mine.status !== 'done' && mine.status !== 'running' && !phase && runStatus !== 'passed' && current);
  if (stopped) {
    const earlier = mine.status === 'failed' && !current;
    return {
      state: 'stopped',
      run_status: runStatus,
      exit_reason: mine.exitReason,
      next_command: nextCommand(events, mine, rows, runStatus, earlier),
      pending: [],
    };
  }
  if (mine.status === 'done' && changesCode(step) && emptyScope(events, step, attempt)) {
    return { ...EMPTY_OUTPUTS, state: 'no_changes' };
  }
  return EMPTY_OUTPUTS;
}

interface ReviewCardPayload {
  outcome: 'approve' | 'changes_requested';
  findings: ReviewFindingJson[] | undefined;
}

interface ParsedReview {
  id: number;
  step: string | null;
  attempt: number | null;
  payload: ReviewCardPayload | null;
}

interface FixStep {
  fix_step: string | null;
  fix_attempt: number | null;
}

function rowOk(value: SQLOutputValue | undefined): boolean {
  const parsed = z.number().safeParse(value);
  if (parsed.success) return parsed.data === 1;
  const big = z.bigint().safeParse(value);
  return big.success && big.data === 1n;
}

const findingText = z.string().min(1);
const findingSeverity = z.enum(['blocking', 'minor']);
const findingFile = z.string().min(1);
const findingLine = z.number().int().min(1);
const looseFinding = z.object({
  text: findingText,
  severity: z.unknown().optional(),
  file: z.unknown().optional(),
  line: z.unknown().optional(),
});

function findingOf(item: z.infer<typeof looseFinding>): ReviewFindingJson {
  const severity = findingSeverity.safeParse(item.severity);
  const file = findingFile.safeParse(item.file);
  const line = findingLine.safeParse(item.line);
  return {
    severity: severity.success ? severity.data : null,
    text: item.text,
    file: file.success ? file.data : null,
    line: line.success ? line.data : null,
  };
}

// Looser than the shared `review` schema on purpose: an older or damaged finding still shows its text on the card.
function readReviewCard(row: { payload_json?: unknown }): ReviewCardPayload | null {
  const raw = z.string().safeParse(row.payload_json);
  if (!raw.success) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.data);
  } catch {
    return null;
  }
  const body = z.object({
    outcome: z.enum(['approve', 'changes_requested']),
    findings: z.array(looseFinding).optional(),
  }).safeParse(parsed);
  if (!body.success) return null;
  if (body.data.findings === undefined) return { outcome: body.data.outcome, findings: undefined };
  const findings = body.data.findings.map(findingOf);
  return { outcome: body.data.outcome, findings };
}

function reviewEvents(reader: EventLogReadOnly, runId: string): ParsedReview[] {
  const parsed: ParsedReview[] = [];
  for (const row of reader.query(
    `SELECT id, step, attempt, payload_json FROM events WHERE run_id = ? AND type = 'review' ORDER BY id`,
    runId,
  )) {
    const id = numberCell(row.id);
    if (id === null) continue;
    parsed.push({
      id,
      step: textCell(row.step),
      attempt: numberCell(row.attempt),
      payload: readReviewCard(row),
    });
  }
  return parsed;
}

function matchReview(parsed: readonly ParsedReview[], step: string, attempt: number): ParsedReview | undefined {
  const exact = parsed.filter((row) => row.step === step && row.attempt === attempt).at(-1);
  if (exact !== undefined) return exact;
  const loose = parsed.filter((row) => row.step === step && row.attempt === null).at(-1);
  if (loose !== undefined) return loose;
  if (parsed.some((row) => row.step === step)) return undefined;
  const part = parseStepName(step)?.part;
  const of = part === undefined ? undefined : { part };
  const slots = [1, 2, 3].flatMap((round) => {
    const slot = inPart(stepName('review', round), of);
    return parsed.some((row) => row.step === slot) ? [] : [slot];
  });
  const index = slots.indexOf(step);
  if (index < 0) return undefined;
  return parsed.filter((row) => row.step === null)[index];
}

function findingsOf(matched: ParsedReview): ReviewFindingJson[] | null {
  const stored = matched.payload?.findings;
  if (stored === undefined) return null;
  return stored;
}

function criteriaOf(reader: EventLogReadOnly, eventId: number): ReviewCriterionJson[] {
  return reader.query(
    `SELECT item, ok, note FROM check_rows WHERE event_id = ? AND gate = 'review' ORDER BY id`,
    eventId,
  ).flatMap((row) => {
    const item = z.string().safeParse(row.item);
    const ac = item.success ? /^ac-(\d+)$/.exec(item.data) : null;
    const number = ac === null || ac[1] === undefined ? Number.NaN : Number(ac[1]);
    if (!Number.isInteger(number)) return [];
    const note = z.string().safeParse(row.note);
    const status = rowOk(row.ok) ? 'met' : note.success && note.data === 'missing' ? 'missing' : 'unmet';
    return [{ ac: number, status }];
  });
}

function fixOf(reader: EventLogReadOnly, runId: string, step: string): FixStep {
  const id = parseStepName(step);
  if (id?.kind !== 'review') return { fix_step: null, fix_attempt: null };
  const fixStep = inPart(stepName('review-fix', id.round), id.part === undefined ? undefined : { part: id.part });
  const attempt = numberCell(reader.query(
    'SELECT MAX(attempt) AS n FROM steps WHERE run_id = ? AND step = ?',
    runId,
    fixStep,
  )[0]?.n);
  if (attempt === null || !Number.isInteger(attempt) || attempt < 1) return { fix_step: null, fix_attempt: null };
  return { fix_step: fixStep, fix_attempt: attempt };
}

function reviewOutputs(input: {
  reader: EventLogReadOnly;
  runId: string;
  step: string;
  attempt: number;
}): ReviewOutputs {
  const filtered = input.reader.query(
    `SELECT 1 FROM events e JOIN steps s ON s.run_id = e.run_id AND s.step = 'filter-1'
      WHERE e.run_id = ? AND e.type = 'review_filter' LIMIT 1`,
    input.runId,
  ).length > 0;
  const fix = { ...fixOf(input.reader, input.runId, input.step), filter_step: filtered ? 'filter-1' : null };
  const matched = matchReview(reviewEvents(input.reader, input.runId), input.step, input.attempt);
  if (matched === undefined) return { gap: 'missing', outcome: null, findings: null, criteria: [], ...fix };
  if (matched.payload === null) return { gap: 'malformed', outcome: null, findings: null, criteria: [], ...fix };
  return {
    gap: null,
    outcome: matched.payload.outcome,
    findings: findingsOf(matched),
    criteria: criteriaOf(input.reader, matched.id),
    ...fix,
  };
}

/** `review-fix-<n>` answers `review-<n>`. Any other step was checked by the first review after it, in the same plan part. */
function reviewOf(reader: EventLogReadOnly, runId: string, step: string, attempt: number): ReviewFindingJson[] | null {
  const id = parseStepName(step);
  const rows = attemptsOf(reader, runId);
  const answered = id?.kind === 'review-fix' ? inPart(stepName('review', id.round), id.part === undefined ? undefined : { part: id.part }) : undefined;
  const mine = rows.findIndex((row) => row.step === step && row.attempt === attempt);
  const review = answered === undefined
    ? rows.slice(mine + 1).find((row) => parseStepName(row.step)?.kind === 'review' && parseStepName(row.step)?.part === id?.part)?.step
    : answered;
  if (review === undefined) return [];
  const last = rows.filter((row) => row.step === review).at(-1)?.attempt ?? 1;
  const matched = matchReview(reviewEvents(reader, runId), review, last);
  return matched === undefined ? [] : findingsOf(matched);
}

function filterOutputs(reader: EventLogReadOnly, runId: string): FilterOutputs {
  const last = reader.query(
    `SELECT payload_json FROM events WHERE run_id = ? AND type = 'review_filter' ORDER BY id DESC LIMIT 1`,
    runId,
  )[0];
  if (last === undefined) return { gap: 'missing', findings: [] };
  try {
    return {
      gap: null,
      findings: readPayload(last, 'review_filter').findings.map(({ decision, severity, file, line, text, reason }) => (
        { decision, severity, file: file ?? null, line: line ?? null, text, reason }
      )),
    };
  } catch {
    return { gap: 'malformed', findings: [] };
  }
}

type PlanBytes =
  | { kind: 'absent' }
  | { kind: 'unreadable' }
  | { kind: 'text'; text: string; bytes: number };

function readPlanBytes(path: string): PlanBytes {
  let buffer: Buffer;
  try {
    buffer = readFileSync(path);
  } catch (error) {
    // SAFETY: readFileSync throws an ErrnoException.
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { kind: 'absent' };
    return { kind: 'unreadable' };
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return { kind: 'text', text, bytes: buffer.byteLength };
  } catch {
    return { kind: 'unreadable' };
  }
}

function lineCount(text: string): number {
  if (text === '') return 0;
  const trimmed = text.endsWith('\n') ? text.slice(0, -1) : text;
  return trimmed.split('\n').length;
}

function blankPlan(state: PlanMd['state']): PlanMd {
  return { state, text: null, front_matter: null, body: null, lines: null, bytes: null };
}

function planDocument(loaded: PlanBytes, running: boolean): PlanMd {
  if (loaded.kind === 'text') {
    const split = splitPlanFrontMatter(loaded.text);
    return {
      state: 'ok',
      text: loaded.text,
      front_matter: split.front_matter,
      body: split.body,
      lines: lineCount(loaded.text),
      bytes: loaded.bytes,
    };
  }
  if (loaded.kind === 'unreadable') return blankPlan('unreadable');
  if (running) return blankPlan('pending');
  return blankPlan('missing');
}

function builderStarted(reader: EventLogReadOnly, runId: string): boolean {
  return reader.query("SELECT rowid FROM steps WHERE run_id = ? AND role = 'builder' LIMIT 1", runId).length > 0;
}

/** The prompt, diff line, plan slice and review findings for one step attempt. Reads only. */
export function readStep(options: {
  reader: EventLogReadOnly;
  env: NodeJS.ProcessEnv;
  runId: string;
  step: string;
  attempt: string;
}): StepPage {
  const { reader, env, runId, step, attempt } = options;
  const attemptNumber = parseAttempt(attempt);
  if (!isSlug(step) || attemptNumber === undefined) {
    return { schema_version: 1, step: null };
  }
  const row = reader.query('SELECT repo, ticket, status FROM runs WHERE run_id = ?', runId)[0];
  if (row === undefined) return { schema_version: 1, step: null };
  const repo = textCell(row.repo);
  const ticket = textCell(row.ticket);
  const folder = folderOf(env, repo, ticket);
  const gaps: string[] = [];
  let prompt: string | null = null;
  let diff: string | null = null;
  let patch: string | undefined;
  let plan: PlanRow[] = [];
  let slice: PlanSlice | undefined;
  let planMarkdown: string | undefined;
  let loaded: PlanBytes = { kind: 'absent' };
  if (folder !== undefined && repo !== null && ticket !== null) {
    const scoped = openRunFolder(env, { repo, ticket }).run(runId);
    const artifacts = openStepArtifacts({ env, repo, ticket, runId }, step, attemptNumber);
    const saved = readText(join(folder, artifacts.prompt));
    if (saved === undefined) gaps.push('missing');
    else prompt = saved;
    if (builderStarted(reader, runId)) {
      patch = readText(scoped.diff.path);
      const line = patch?.split('\n')[0];
      diff = line === undefined || line === '' ? null : line;
    }
    if (step === 'plan') {
      loaded = readPlanBytes(scoped.plan.path);
      planMarkdown = loaded.kind === 'text' ? loaded.text : undefined;
      slice = planSlice(planMarkdown, readContextPack({ env, repo, ticket, runId }));
      plan = slice.rows;
      if (slice.gap) gaps.push('plan.md');
    } else {
      slice = planOf(env, repo, ticket, runId);
      plan = slice.rows;
      if (slice.gap) gaps.push('plan.md');
    }
  } else {
    gaps.push('missing', 'plan.md');
  }
  const outputs = outputsOf(reader, runId, step, attemptNumber, textCell(row.status));
  const planMd = step === 'plan'
    ? planDocument(loaded, outputs.state === 'running')
    : null;
  const packPath = repo !== null && ticket !== null
    ? openRunFolder(env, { repo, ticket }).run(runId).pack.path
    : undefined;
  return {
    schema_version: 1,
    step: {
      prompt,
      diff,
      plan,
      review: reviewOf(reader, runId, step, attemptNumber),
      gaps,
      plan_md: planMd,
      plan_outputs: step === 'plan'
        ? planOutputs({
          env,
          reader,
          runId,
          packPath,
          repo,
          ticket,
          slice,
          markdown: planMarkdown,
        })
        : null,
      review_outputs: parseStepName(step)?.kind === 'review' ? reviewOutputs({ reader, runId, step, attempt: attemptNumber }) : null,
      filter_outputs: step === 'filter-1' ? filterOutputs(reader, runId) : null,
      builder_outputs: builderOutputs({ reader, runId, step, attempt: attemptNumber, patch }),
      test_outputs: testOutputs(reader, runId, step, attemptNumber, outputs.state),
      grill_outputs: grillOutputs({ reader, env, runId, step, attempt: attemptNumber }),
      mockup_outputs: mockupOutputs({ reader, env, runId, step, attempt: attemptNumber }),
      outputs,
    },
  };
}
