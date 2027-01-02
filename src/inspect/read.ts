import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, relative } from 'node:path';
import type { SQLOutputValue } from 'node:sqlite';

import { z } from 'zod';

import { formatUsdCents } from '../cost/format.js';
import { fixLoopCap } from '../config/load.js';
import { RepoFileSchema } from '../config/schema.js';
import { readYamlConfig } from '../config/yaml.js';
import { openRunHistory } from '../event-log/history.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { isKnownEventType, readPayload, readTolerantPayload } from '../event-log/payloads.js';
import { FactoryError } from '../platform/errors.js';
import { isJsonRecord, isJsonValue, jsonText, type JsonValue } from '../platform/json.js';
import { durationWords } from '../platform/duration.js';
import { planParts } from '../plan/contract.js';
import { isWithinOrSamePath, resolveComparablePath } from '../platform/path-helpers.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { readTicketSnapshot } from '../run-folder/intake.js';
import { openRunFolder } from '../run-folder/folder.js';
import { folderOf } from '../run-folder/step-artifacts.js';
import { isSlug } from '../run-folder/path.js';
import { readPlanApproval } from '../run-state/approval.js';
import { laneOf, type Lane } from './lanes.js';
import { costText } from './cost-text.js';
import { earlierPartState, flowStateOf, type FlowStateJson } from './flow-state.js';
import { nextActionOf, type NextActionJson } from './next-action.js';
import { textCell, wholeNumber } from './sql-cells.js';
import type { ProcessTable } from '../ports/process-table.js';
import { countFixLoops } from '../run-state/fix-loops.js';
import { partProgress, type PartProgress } from '../run-state/part-progress.js';
import { draftPrsOf, type SavedDraft } from '../run-state/parts.js';
import { recoveryOf } from '../run-state/pre-approval-next.js';
import { runDuration } from '../run-state/run-duration.js';
import { isPhase } from '../event-log/schema.js';
import { parseStepName } from '../event-log/step-id.js';
import { SKIPPED } from '../run/explore-progress.js';
import { REPLACED_SQL } from '../status/next-of.js';
import { costByRun, hasLiveProcess } from '../status/run-facts.js';

const NO_COST = '\u2013';
const text = z.string().min(1);
const nullableText = text.nullable();

type SqlRow = Record<string, SQLOutputValue>;

interface RunSummary {
  run_id: string;
  ticket: string | null;
  repo: string | null;
  flow: string | null;
  status: string | null;
  last_event_at: string | null;
  cost: string;
  stale: boolean;
}

interface UsageJson {
  cost: string;
  detail: string | null;
  reported_usd: number;
  estimated_usd: number;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
  reasoning_tokens: number | null;
  context_used: number | null;
  context_window: number | null;
}

interface StepJson {
  step: string;
  attempt: number;
  role: string | null;
  model: string | null;
  purpose: string | null;
  exit_reason: string | null;
  status: string;
  started_at: string | null;
  ended_at: string | null;
  usage: UsageJson;
}

interface ProcessJson {
  pid: number | null;
  command: string | null;
  step: string | null;
  started_at: string | null;
  ended_at: string | null;
}

interface ApprovalJson {
  plan_hash: string | null;
  approver: string | null;
  client: string | null;
  approved_at: string | null;
}

interface MarkJson {
  id: number | null;
  type: string;
  started_at: string | null;
  ended_at: string | null;
  status: string | null;
  command: string | null;
  flow: string | null;
  tier: string | null;
  verifier: string | null;
  outcome: string | null;
  number: number | null;
}

interface OutcomeJson {
  outcome: string | null;
  reason: string | null;
  recorded_at: string | null;
}

interface EventJson {
  id: number | null;
  type: string | null;
  step: string | null;
  role: string | null;
  started_at: string | null;
  ended_at: string | null;
  status: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost: string;
  payload: JsonValue;
  payload_raw?: string;
}

type LaneRow =
  | { source: 'event'; id: number | null; lane: Lane | null }
  | { source: 'step'; step: string | null; attempt: number | null; lane: Lane | null };

const draftFile = z.object({
  url: text,
  ticket: text,
  headSha: text,
  outcome: z.enum(['approve', 'changes_requested']),
  problems: z.array(z.string()),
  criteria: z.array(z.object({ ac: z.number(), text: z.string(), met: z.boolean(), evidence: z.string(), evidenceFound: z.boolean() })),
  gates: z.array(z.object({ gate: z.string(), ok: z.boolean(), note: z.string() })),
  findings: z.array(z.object({
    severity: z.enum(['blocking', 'minor']),
    file: z.string().optional(),
    line: z.number().optional(),
    text: z.string(),
    decision: z.enum(['keep', 'low_confidence', 'drop']),
  })),
});

/** Flow F only. */
interface ReviewJson {
  /** `review.md` as stored, or null when it is missing or cannot be read. */
  text: string | null;
  /** `review.json`, or null when it is missing or invalid, as on runs from before it was written. */
  draft: z.infer<typeof draftFile> | null;
  verdict: 'approve' | 'changes_requested' | null;
  /** The linked ticket key. `runs.ticket` of a flow F run is the pull request URL. */
  ticket: string | null;
  pr_number: number | null;
  pr_url: string | null;
  /** Findings the `review_filter` event marks `drop`. Null when there is no readable event. */
  dropped: number | null;
  /** True when the run has a `filter-1` step to link to. */
  filtered: boolean;
}

interface RunDetail extends RunSummary {
  started_at: string | null;
  ended_at: string | null;
  tier: string | null;
  base_commit: string | null;
  config_hash: string | null;
  summary: string | null;
  pr: Pick<SavedDraft, 'number' | 'url' | 'merged_at'> | null;
  fix_loops: { count: number; cap: number | null };
  /** Only for a plan with several parts, once the first one started. */
  parts?: PartJson[];
  duration: string;
  approval_wait: string | null;
  approval_from: string | null;
  approved_line: string | null;
  approval_ended_at: string | null;
  totals: UsageJson;
  marks: MarkJson[];
  steps: StepJson[];
  processes: ProcessJson[];
  approvals: ApprovalJson[];
  outcomes: OutcomeJson[];
  gaps: string[];
  lanes: LaneRow[];
  worktree: WorktreeJson | null;
  run_folder: RunFolderJson | null;
  app_run: AppRunJson | null;
  review: ReviewJson | null;
  flow_state: FlowStateJson | null;
  /** What a person does next. Null while the run works normally. */
  next_action: NextActionJson | null;
}

interface PartJson extends Pick<PartProgress, 'part' | 'total' | 'title' | 'state'> {
  fix_loops: { count: number; cap: number | null };
  /** Null for a part that did not start. */
  duration: string | null;
  usage: UsageJson;
  pr: Pick<SavedDraft, 'number' | 'url' | 'merged_at'> | null;
  /** The flow map of a part that a later one followed. Null for the latest part, whose map is the run's, and for one that did not start. */
  flow_state: FlowStateJson | null;
}

interface WorktreeJson {
  path: string;
  mode: 'linked' | 'standalone';
  removed: boolean;
  exists: boolean;
}

interface RunFolderJson {
  /** Absolute `<runsRoot>/<repo>/<ticket>/runs/<runId>`. */
  path: string;
  /** The displayed artifacts that exist, relative to `path`. */
  files: string[];
}

interface AppRunJson {
  command: string;
  /** `ui.port`. Factory sets `PORT` to it when it starts the command itself. */
  port: number | null;
  /** The folder of the command inside the worktree. Null for the top folder. */
  cwd: string | null;
  url: string | null;
}

function cell(value: SQLOutputValue | undefined, gap: string, gaps: string[]): string | null {
  const parsed = textCell(value);
  if (parsed !== null) return parsed;
  gaps.push(gap);
  return null;
}

function nullableCell(value: SQLOutputValue | undefined): string | null {
  const parsed = nullableText.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const TOKEN_COLUMNS = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'reasoning_tokens'] as const;

function finiteNumber(value: SQLOutputValue | undefined): number | null {
  const parsed = z.number().finite().safeParse(value);
  if (parsed.success) return parsed.data;
  const big = z.bigint().safeParse(value);
  return big.success ? Number(big.data) : null;
}

function emptyUsage(): UsageJson {
  return {
    cost: NO_COST,
    detail: null,
    reported_usd: 0,
    estimated_usd: 0,
    input_tokens: null,
    output_tokens: null,
    cache_read_tokens: null,
    cache_write_tokens: null,
    reasoning_tokens: null,
    context_used: null,
    context_window: null,
  };
}

function usageOf(rows: readonly SqlRow[]): UsageJson {
  const usageRows = rows.filter((row) => nullableCell(row.type) === 'usage');
  if (usageRows.length === 0) return emptyUsage();
  let priced = 0;
  let reportedCount = 0;
  let unpriced = 0;
  let usd = 0;
  let reportedUsd = 0;
  let estimatedUsd = 0;
  const tokens: Record<(typeof TOKEN_COLUMNS)[number], number | null> = {
    input_tokens: null,
    output_tokens: null,
    cache_read_tokens: null,
    cache_write_tokens: null,
    reasoning_tokens: null,
  };
  let contextUsed: number | null = null;
  let contextWindow: number | null = null;
  for (const row of usageRows) {
    const cost = finiteNumber(row.cost_usd);
    if (cost === null) unpriced += 1;
    else {
      priced += 1;
      usd += cost;
      if (nullableCell(row.usage_source) === 'reported') {
        reportedCount += 1;
        reportedUsd += cost;
      } else estimatedUsd += cost;
    }
    for (const name of TOKEN_COLUMNS) {
      const value = finiteNumber(row[name]);
      if (value !== null) tokens[name] = (tokens[name] ?? 0) + value;
    }
    contextUsed = finiteNumber(row.context_used);
    contextWindow = finiteNumber(row.context_window);
  }
  const estimatedCount = priced - reportedCount;
  const label = priced === 0 ? null : reportedCount === priced ? 'reported' : reportedCount === 0 ? 'est.' : 'reported + est.';
  const figure = label === null ? NO_COST : `${formatUsdCents(usd)} ${label}`;
  return {
    cost: label === null ? NO_COST : unpriced > 0 ? `≥ ${figure}` : figure,
    detail: reportedCount > 0 && estimatedCount > 0 ? `${formatUsdCents(reportedUsd)} reported + ${formatUsdCents(estimatedUsd)} est.` : null,
    reported_usd: reportedUsd,
    estimated_usd: estimatedUsd,
    input_tokens: tokens.input_tokens,
    output_tokens: tokens.output_tokens,
    cache_read_tokens: tokens.cache_read_tokens,
    cache_write_tokens: tokens.cache_write_tokens,
    reasoning_tokens: tokens.reasoning_tokens,
    context_used: contextUsed,
    context_window: contextWindow,
  };
}

/** Inclusive: the ticket says 7 days or more. This is not worktree cleanup in `factory clean`. */
const OUTCOME_MISSING_MS = 7 * 24 * 60 * 60 * 1000;

/** The latest approval whose hash is the current plan.md, or none when the file or a match is missing. */
function matchingApproval(
  env: NodeJS.ProcessEnv,
  reader: EventLogReadOnly,
  runId: string,
  repo: string | null,
  ticket: string | null,
) {
  if (repo === null || ticket === null) return { line: null, endedAt: null };
  const matched = readPlanApproval({ env, reader, repo, ticket, runId }).matchingRow();
  if (matched?.approved_at == null) return { line: null, endedAt: null };
  return { line: 'approved', endedAt: matched.approved_at };
}

function approvalWait(from: string | null, approvedAt: string | null): string | null {
  if (from === null || approvedAt === null) return null;
  const ms = Date.parse(approvedAt) - Date.parse(from);
  if (!Number.isFinite(ms) || ms < 0) return null;
  return durationWords(ms);
}

function stepKey(step: string | null, attempt: number | null): string {
  return `${step ?? ''}\0${attempt ?? ''}`;
}

function markOf(row: SqlRow, type: string): MarkJson {
  return {
    id: wholeNumber(row.id),
    type,
    started_at: nullableCell(row.started_at),
    ended_at: nullableCell(row.ended_at),
    status: nullableCell(row.status),
    command: null,
    flow: null,
    tier: null,
    verifier: null,
    outcome: null,
    number: null,
  };
}

function markFrom(row: SqlRow, type: string | null, payload: JsonValue): MarkJson | null {
  // An explorer that never started has no step row, so its event is all there is to link to.
  if (type === 'explorer' && row.attempt === null) {
    return {
      ...markOf(row, type),
      outcome: readTolerantPayload(row, 'explorer')?.skipped ?? SKIPPED.note,
    };
  }
  if (type !== 'route' && type !== 'gate' && type !== 'verifier' && type !== 'draft_pr') return null;
  if (!isJsonRecord(payload)) return null;
  const mark = markOf(row, type);
  if (type === 'gate') {
    const command = jsonText.safeParse(payload.command);
    if (!command.success) return null;
    mark.command = command.data;
    return mark;
  }
  if (type === 'route') {
    const flow = jsonText.safeParse(payload.flow);
    const tier = jsonText.safeParse(payload.tier);
    if (!flow.success || !tier.success) return null;
    mark.flow = flow.data;
    mark.tier = tier.data;
    return mark;
  }
  if (type === 'verifier') {
    const name = jsonText.safeParse(payload.verifier);
    const outcome = jsonText.safeParse(payload.status);
    if (!name.success || !outcome.success) return null;
    mark.verifier = name.data;
    mark.outcome = outcome.data;
    return mark;
  }
  const number = z.number().int().safeParse(payload.number);
  if (!number.success) return null;
  mark.number = number.data;
  return mark;
}

function summaryOf(runId: string, row: SqlRow, gaps: string[]): Omit<RunSummary, 'cost' | 'stale'> {
  const prefix = `runs.${runId}`;
  return {
    run_id: runId,
    ticket: cell(row.ticket, `${prefix}.ticket`, gaps),
    repo: cell(row.repo, `${prefix}.repo`, gaps),
    flow: cell(row.flow, `${prefix}.flow`, gaps),
    status: cell(row.status, `${prefix}.status`, gaps),
    last_event_at: cell(row.last_event_at, `${prefix}.last_event_at`, gaps),
  };
}

async function staleOf(processTable: ProcessTable, status: string | null, rows: readonly SqlRow[]): Promise<boolean> {
  if (status === null || !isPhase(status)) return false;
  return !(await hasLiveProcess(processTable, rows));
}

function eventPayload(row: SqlRow, gaps: string[]): JsonValue {
  const id = wholeNumber(row.id);
  const type = text.safeParse(row.type);
  const gap = `events.${id === null ? 'unknown' : String(id)}.payload`;
  if (!type.success) {
    gaps.push(gap);
    return null;
  }
  if (isKnownEventType(type.data)) {
    try {
      const value = readPayload({ payload_json: row.payload_json }, type.data);
      if (value === undefined || !isJsonValue(value)) return null;
      return value;
    } catch {
      gaps.push(gap);
      return null;
    }
  }
  if (row.payload_json === null) return null;
  const raw = z.string().safeParse(row.payload_json);
  if (!raw.success) {
    gaps.push(gap);
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw.data);
    if (!isJsonValue(parsed)) {
      gaps.push(gap);
      return null;
    }
    return parsed;
  } catch {
    gaps.push(gap);
    return null;
  }
}

function eventCost(row: SqlRow): string {
  const usd = finiteNumber(row.cost_usd);
  if (usd === null) return NO_COST;
  const source = nullableCell(row.usage_source);
  if (source === 'reported') return `${formatUsdCents(usd)} reported`;
  if (source === 'estimated') return `${formatUsdCents(usd)} est.`;
  return NO_COST;
}

function readEvent(row: SqlRow, gaps: string[]): EventJson {
  const gapCount = gaps.length;
  const payload = eventPayload(row, gaps);
  const event: EventJson = {
    id: wholeNumber(row.id),
    type: nullableCell(row.type),
    step: nullableCell(row.step),
    role: nullableCell(row.role),
    started_at: nullableCell(row.started_at),
    ended_at: nullableCell(row.ended_at),
    status: nullableCell(row.status),
    input_tokens: finiteNumber(row.input_tokens),
    output_tokens: finiteNumber(row.output_tokens),
    cost: eventCost(row),
    payload,
  };
  const raw = text.safeParse(row.payload_json);
  // payload null can also be a parsed JSON null; only a new gap means the stored text was rejected.
  if (gaps.length > gapCount && raw.success) event.payload_raw = raw.data;
  return event;
}

/** A row with no readable `step`, `attempt` or `status` is left out, and each bad field is a gap. */
function readSteps(rows: readonly SqlRow[], gaps: string[]): StepJson[] {
  const steps: StepJson[] = [];
  for (const row of rows) {
    const step = cell(row.step, 'steps.unknown.step', gaps);
    const attempt = wholeNumber(row.attempt);
    if (attempt === null) gaps.push(`steps.${step ?? 'unknown'}.attempt`);
    const status = cell(row.status, `steps.${step ?? 'unknown'}.status`, gaps);
    if (step === null || attempt === null || status === null) continue;
    const endedAt = nullableCell(row.ended_at);
    // shortcut: gap name has no attempt, so two finished attempts of one step share steps.<step>.ended_at; add the attempt when a UI must tell them apart.
    if ((status === 'done' || status === 'failed') && endedAt === null) gaps.push(`steps.${step}.ended_at`);
    steps.push({
      step,
      attempt,
      role: nullableCell(row.role),
      model: nullableCell(row.model),
      purpose: nullableCell(row.purpose),
      exit_reason: nullableCell(row.exit_reason),
      status,
      started_at: nullableCell(row.started_at),
      ended_at: endedAt,
      usage: emptyUsage(),
    });
  }
  return steps;
}

function readProcesses(rows: readonly SqlRow[]): ProcessJson[] {
  return rows.map((row) => ({
    pid: wholeNumber(row.pid),
    command: nullableCell(row.command),
    step: nullableCell(row.step),
    started_at: nullableCell(row.started_at),
    ended_at: nullableCell(row.ended_at),
  }));
}

function readApprovals(
  env: NodeJS.ProcessEnv,
  reader: EventLogReadOnly,
  runId: string,
  repo: string | null,
  ticket: string | null,
): ApprovalJson[] {
  return readPlanApproval({
    env,
    reader,
    repo: repo ?? '',
    ticket: ticket ?? '',
    runId,
  }).rows.map((row) => ({
    plan_hash: row.plan_hash,
    approver: row.approver,
    client: row.client,
    approved_at: row.approved_at,
  }));
}

// shortcut: a folder with no run row is not listed; scan runs/ when a screen must show it.
function missingFolder(env: NodeJS.ProcessEnv, repo: string | null, ticket: string | null): string | null {
  if (repo === null || ticket === null) return null;
  try {
    if (existsSync(openRunFolder(env, { repo, ticket }).path)) return null;
  } catch (error) {
    if (error instanceof FactoryError) return null;
    throw error;
  }
  return `runs/${repo}/${ticket}`;
}

function outcomeGap(status: string | null, endedAt: string | null, nowMs: number, count: number): boolean {
  if (status !== 'passed' || count > 0 || endedAt === null) return false;
  const age = nowMs - Date.parse(endedAt);
  return Number.isFinite(age) && age >= OUTCOME_MISSING_MS;
}

function readOutcomes(rows: readonly SqlRow[]): OutcomeJson[] {
  return rows.map((row) => ({
    outcome: nullableCell(row.outcome),
    reason: nullableCell(row.reason),
    recorded_at: nullableCell(row.recorded_at),
  }));
}

function latestEvent(reader: EventLogReadOnly, runId: string, type: string): SqlRow | undefined {
  return reader.query(
    'SELECT id, payload_json FROM events WHERE run_id = ? AND type = ? ORDER BY id DESC LIMIT 1',
    runId,
    type,
  )[0];
}

/** Latest `worktree_created`, including after a later remove. A missing or rejected payload is null. */
function worktreeOf(reader: EventLogReadOnly, runId: string): WorktreeJson | null {
  const found = openRunHistory(reader, runId).worktree(readTolerantPayload);
  return found === undefined ? null : { path: found.path, mode: found.mode, removed: found.removed, exists: existsSync(found.path) };
}

const ARTIFACT_FILES = ['plan.md', 'review.md', 'decisions.md', 'refined-acs.md', 'frozen-tests.json', 'mockup.figcraft', 'evidence/diff.patch'];
const ARTIFACT_DIRS = ['prompts', 'conversations', 'evidence/gates', 'evidence/screenshots', 'mockup', 'explore'];

function namesUnder(root: string, dir: string): string[] {
  try {
    return readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
      .map((entry) => relative(root, join(entry.parentPath, entry.name)));
  } catch {
    return [];
  }
}

/** A regular file that, with symlinks followed, is inside `root`. Any read error is a no. */
function isFileInside(root: string, name: string): boolean {
  try {
    const path = join(root, name);
    return statSync(path).isFile() && isWithinOrSamePath(resolveComparablePath(root), resolveComparablePath(path));
  } catch {
    return false;
  }
}

/** Null when the folder cannot be named, is missing, or is a symlink out of the ticket folder. Creates nothing. */
function runFolderOf(env: NodeJS.ProcessEnv, runId: string, repo: string | null, ticket: string | null): RunFolderJson | null {
  if (repo === null || ticket === null) return null;
  try {
    const folder = openRunFolder(env, { repo, ticket });
    const { path } = folder.run(runId);
    if (!existsSync(path) || !isWithinOrSamePath(resolveComparablePath(folder.path), resolveComparablePath(path))) return null;
    const names = [...ARTIFACT_FILES, ...ARTIFACT_DIRS.flatMap((dir) => namesUnder(path, dir))];
    return { path, files: names.filter((name) => isFileInside(path, name)).sort() };
  } catch (error) {
    if (error instanceof FactoryError) return null;
    throw error;
  }
}

const APP_URL = /^https?:\/\/\S+$/;

const repoUi = z.object({
  ui: z.object({
    dev_server: z.string().min(1),
    url: z.string(),
    port: z.number().optional(),
  }).optional(),
  gates_cwd: z.string().optional(),
});

/** Repo yaml `ui` and `gates_cwd` only. A missing, unreadable or invalid file is null; the run page still answers. */
function appRunOf(env: NodeJS.ProcessEnv, repo: string | null): AppRunJson | null {
  if (repo === null || !isSlug(repo)) return null;
  const file = join(resolveFactoryPaths(env).reposDir, `${repo}.yaml`);
  try {
    const raw = readYamlConfig({ file, bytes: readFileSync(file) }).value ?? {};
    // RepoFileSchema's inferred output drops the dynamic partial keys, so ui is read from the same value.
    if (!RepoFileSchema.safeParse(raw).success) return null;
    const ui = repoUi.safeParse(raw);
    if (!ui.success || ui.data.ui === undefined) return null;
    const { gates_cwd: folder = '.', ui: { url, port, dev_server: command } } = ui.data;
    return { command, port: port ?? null, cwd: normalize(folder) === '.' ? null : normalize(folder), url: APP_URL.test(url) ? url : null };
  } catch {
    return null;
  }
}

const pullFile = z.object({ number: z.number().int(), url: z.string().regex(/^https?:\/\/\S+$/), ticketKey: text.optional() });

function readUtf8(path: string): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
  } catch {
    return null;
  }
}

function payloadOf<T extends 'review' | 'review_filter'>(reader: EventLogReadOnly, runId: string, type: T) {
  const row = latestEvent(reader, runId, type);
  if (row === undefined) return null;
  try {
    return readPayload(row, type);
  } catch {
    return null;
  }
}

function reviewPageOf(
  env: NodeJS.ProcessEnv,
  reader: EventLogReadOnly,
  runId: string,
  repo: string | null,
  ticket: string | null,
): ReviewJson {
  let text: string | null = null;
  let draft: ReviewJson['draft'] = null;
  let pull: z.infer<typeof pullFile> | undefined;
  if (repo !== null && ticket !== null && folderOf(env, repo, ticket) !== undefined) {
    const folder = openRunFolder(env, { repo, ticket }).run(runId);
    text = readUtf8(folder.review.path);
    try {
      draft = draftFile.parse(JSON.parse(readFileSync(folder.reviewJson.path, 'utf8')));
    } catch {
      draft = null;
    }
    try {
      pull = pullFile.parse(JSON.parse(readFileSync(folder.pullRequest.path, 'utf8')));
    } catch {
      pull = undefined;
    }
  }
  const filter = payloadOf(reader, runId, 'review_filter');
  return {
    text,
    draft,
    verdict: payloadOf(reader, runId, 'review')?.outcome ?? null,
    ticket: pull?.ticketKey ?? null,
    pr_number: pull?.number ?? null,
    pr_url: pull?.url ?? null,
    dropped: filter === null ? null : filter.findings.filter((finding) => finding.decision === 'drop').length,
    filtered: reader.query("SELECT 1 FROM steps WHERE run_id = ? AND step = 'filter-1' LIMIT 1", runId).length > 0,
  };
}

/** `since` absent or blank is 0. Anything that is not a string of digits is refused as no events. */
function sinceOf(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === '') return 0;
  const parsed = z.string().regex(/^\d+$/).safeParse(raw);
  return parsed.success ? Number(parsed.data) : undefined;
}

export interface RunPage {
  schema_version: 1;
  run: RunDetail | null;
}

export interface EventPage {
  schema_version: 1;
  events: EventJson[];
}

/** One run, or `run: null` when the id is absent. A bad payload or a finished step with no end is a gap. */
export async function readRun(options: {
  reader: EventLogReadOnly;
  processTable: ProcessTable;
  runId: string;
  env: NodeJS.ProcessEnv;
  nowIso: string;
  nowMs: number;
}): Promise<RunPage> {
  const { reader, processTable, runId, env, nowIso, nowMs } = options;
  const row = reader.query(
    `SELECT r.ticket, r.repo, r.flow, r.status, r.started_at, r.ended_at, r.tier, r.base_commit, r.config_hash,
            ${REPLACED_SQL} AS replaced,
            COALESCE((SELECT MAX(e.started_at) FROM events e WHERE e.run_id = r.run_id), r.started_at) AS last_event_at
       FROM runs r
      WHERE r.run_id = ?`,
    runId,
  )[0];
  if (row === undefined) return { schema_version: 1, run: null };
  const fieldGaps: string[] = [];
  const summary = summaryOf(runId, row, fieldGaps);
  const startedAt = nullableCell(row.started_at);
  const endedAt = nullableCell(row.ended_at);
  const events = reader.query(
    `SELECT id, type, step, attempt, role, started_at, ended_at, status, payload_json, cost_usd, usage_source,
            input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens,
            context_used, context_window
       FROM events
      WHERE run_id = ?
      ORDER BY id`,
    runId,
  );
  const endGaps: string[] = [];
  const steps = readSteps(reader.query(
    'SELECT step, attempt, role, model, purpose, exit_reason, status, started_at, ended_at FROM steps WHERE run_id = ? ORDER BY rowid',
    runId,
  ), endGaps);
  const known = new Set(steps.map((step) => stepKey(step.step, step.attempt)));
  const gaps: string[] = [];
  const lanes: LaneRow[] = [];
  const approvals = readApprovals(env, reader, runId, summary.repo, summary.ticket);
  const matched = matchingApproval(env, reader, runId, summary.repo, summary.ticket);
  const approvedAt = matched.endedAt;
  const approvedMs = approvedAt === null ? Number.NaN : Date.parse(approvedAt);
  let waitFrom: string | null = null;
  let latestAwaiting: string | null = null;
  let marks: MarkJson[] = [];
  for (const event of events) {
    const payload = eventPayload(event, gaps);
    const type = nullableCell(event.type);
    const stepName = nullableCell(event.step);
    const attempt = wholeNumber(event.attempt);
    if (type === 'usage' && (stepName === null || attempt === null || !known.has(stepKey(stepName, attempt)))) {
      const id = wholeNumber(event.id);
      gaps.push(`events.${id === null ? 'unknown' : String(id)}.step`);
    }
    if (type === 'run_status' && isJsonRecord(payload)) {
      const to = jsonText.safeParse(payload.to);
      const at = nullableCell(event.started_at);
      if (to.success && to.data === 'awaiting_approval' && at !== null) {
        latestAwaiting = at;
        if (Number.isFinite(approvedMs) && Date.parse(at) <= approvedMs) waitFrom = at;
      }
    }
    // A later review or check replaces the skip.
    if (type === 'review' || type === 'explorer') marks = marks.filter((mark) => mark.type !== 'explorer');
    const mark = markFrom(event, type, payload);
    if (mark !== null) marks.push(mark);
    const parsedKind = type === 'loop' && isJsonRecord(payload) ? jsonText.safeParse(payload.kind) : undefined;
    const kind = parsedKind?.success === true ? parsedKind.data : null;
    lanes.push({
      source: 'event',
      id: wholeNumber(event.id),
      lane: laneOf({ type, role: nullableCell(event.role), kind }),
    });
  }
  for (const step of steps) {
    lanes.push({ source: 'step', step: step.step, attempt: step.attempt, lane: laneOf({ role: step.role }) });
  }
  const usageByStep = new Map<string, SqlRow[]>();
  for (const event of events) {
    if (nullableCell(event.type) !== 'usage') continue;
    const key = stepKey(nullableCell(event.step), wholeNumber(event.attempt));
    if (!known.has(key)) continue;
    const list = usageByStep.get(key);
    if (list === undefined) usageByStep.set(key, [event]);
    else list.push(event);
  }
  const withUsage = steps.map((step) => ({
    ...step,
    usage: usageOf(usageByStep.get(stepKey(step.step, step.attempt)) ?? []),
  }));
  for (const gap of endGaps) gaps.push(gap);
  for (const gap of fieldGaps) gaps.push(gap);
  const folderGap = missingFolder(env, summary.repo, summary.ticket);
  if (folderGap !== null) gaps.push(folderGap);
  const outcomeRows = reader.query(
    'SELECT outcome, reason, recorded_at FROM outcomes WHERE run_id = ? ORDER BY id',
    runId,
  );
  if (outcomeGap(summary.status, endedAt, nowMs, outcomeRows.length)) gaps.push('outcome missing');
  const snapshot = summary.repo !== null && summary.ticket !== null
    ? readTicketSnapshot({ env, repo: summary.repo, ticket: summary.ticket, runId })
    : undefined;
  const processes = reader.query(
    'SELECT pid, command, step, started_at, ended_at, start_time FROM processes WHERE run_id = ? ORDER BY id',
    runId,
  );
  const stale = await staleOf(processTable, summary.status, processes.filter((process) => process.ended_at === null));
  const loops = events.filter((event) => nullableCell(event.type) === 'loop');
  const fixLoops = fixLoopCap(env, summary.flow);
  const endOrNow = summary.status !== null && isPhase(summary.status) ? (stale ? summary.last_event_at : nowIso) : endedAt;
  const starts = events.filter((event) => event.type === 'part_started').map((event) => Number(event.id));
  const { repo, ticket } = summary;
  const plan = starts.length === 0 || repo === null || ticket === null || folderOf(env, repo, ticket) === undefined
    ? undefined
    : openRunFolder(env, { repo, ticket }).run(runId).plan.read();
  const parts = partProgress({ events, status: summary.status, endedAt: endOrNow, planned: planParts(plan ?? '') });
  // The flow map shows one round of build and checks: that of the latest part, not one mixed with earlier parts.
  const current = parts.filter((part) => part.state !== 'pending').at(-1)?.part;
  const flowEvents = events.filter((event) => Number(event.id) < (starts[0] ?? Infinity) || Number(event.id) >= (starts.at(-1) ?? 0));
  const flowSteps = steps.filter((step) => (parseStepName(step.step)?.part ?? current) === current);
  const flow = { flow: summary.flow, approved: approvedAt !== null, fixLoops };
  const flowState = flowStateOf({ ...flow, status: summary.status, events: flowEvents, steps: flowSteps });
  const mapOf = ({ part, state, events: own }: PartProgress): FlowStateJson | null => {
    if (flowState === null || state === 'pending' || part === current) return null;
    const ownSteps = steps.filter((step) => parseStepName(step.step)?.part === part);
    // A later part starts only once this one is done, so its steps read like those of a finished run.
    const ownState = flowStateOf({ ...flow, status: 'passed', events: own, steps: ownSteps });
    return ownState && earlierPartState(flowState, ownState);
  };
  const worktree = worktreeOf(reader, runId);
  return {
    schema_version: 1,
    run: {
      ...summary,
      started_at: startedAt,
      ended_at: endedAt,
      tier: nullableCell(row.tier),
      base_commit: openRunHistory(reader, runId).worktree(readTolerantPayload)?.base_commit ?? nullableCell(row.base_commit),
      config_hash: nullableCell(row.config_hash),
      summary: snapshot?.ticket.summary ?? null,
      pr: draftPrsOf(events, readTolerantPayload).drafts.at(-1) ?? null,
      fix_loops: { count: countFixLoops(loops), cap: fixLoops },
      ...(parts.length > 0 && {
        parts: parts.map((progress) => {
          const { part, total, title, state, fixLoops: count, duration, pr, events: own } = progress;
          return { part, total, title, state, fix_loops: { count, cap: fixLoops }, duration: duration ?? null, usage: usageOf(own), pr: pr ?? null, flow_state: mapOf(progress) };
        }),
      }),
      duration: runDuration(
        startedAt,
        endOrNow,
        events.filter((event) => nullableCell(event.type) === 'run_status'),
      ),
      approval_wait: approvalWait(waitFrom, approvedAt),
      approval_from: approvedAt === null ? latestAwaiting : waitFrom,
      approved_line: matched.line,
      approval_ended_at: matched.endedAt,
      marks,
      cost: costText(costByRun(reader).get(runId)),
      stale,
      totals: usageOf(events),
      steps: withUsage,
      processes: readProcesses(processes),
      approvals,
      outcomes: readOutcomes(outcomeRows),
      gaps,
      lanes,
      worktree,
      run_folder: runFolderOf(env, runId, summary.repo, summary.ticket),
      app_run: appRunOf(env, summary.repo),
      review: summary.flow === 'F' ? reviewPageOf(env, reader, runId, summary.repo, summary.ticket) : null,
      flow_state: flowState,
      next_action: nextActionOf({
        ticket,
        flow: summary.flow,
        status: summary.status,
        stale,
        events,
        steps,
        approved: approvedAt !== null,
        replaced: row.replaced === 1,
        outcomes: outcomeRows.length,
        worktree,
        abandon: () => abandonsOnly({ env, reader, runId, repo, ticket, status: summary.status }),
      }),
    },
  };
}

/** Whether `factory resume` refuses the stopped run. A damaged event reads as no, so the page still opens. */
function abandonsOnly({ env, reader, runId, repo, ticket, status }: {
  env: NodeJS.ProcessEnv;
  reader: EventLogReadOnly;
  runId: string;
  repo: string | null;
  ticket: string | null;
  status: string | null;
}): boolean {
  if (repo === null || ticket === null || status === null) return false;
  try {
    return recoveryOf({ env, reader, runId, repo, ticket, status }).abandon;
  } catch {
    return false;
  }
}

/** Events with `id` greater than `since`, lowest id first. A bad `since` is an empty list. */
export function readEvents(options: {
  reader: EventLogReadOnly;
  runId: string;
  since: string | undefined;
}): EventPage {
  const since = sinceOf(options.since);
  if (since === undefined) return { schema_version: 1, events: [] };
  const gaps: string[] = [];
  const events = options.reader
    .query(
      `SELECT id, type, step, role, started_at, ended_at, status, input_tokens, output_tokens, cost_usd, usage_source, payload_json
         FROM events WHERE run_id = ? AND id > ? ORDER BY id`,
      options.runId,
      since,
    )
    .map((row) => readEvent(row, gaps));
  return { schema_version: 1, events };
}
