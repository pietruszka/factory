import { readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { SQLOutputValue } from 'node:sqlite';

import { MODEL_ROLES } from '../config/models.js';
import { formatUsd } from '../cost/format.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import { ALL_PHASES } from '../event-log/schema.js';
import { FactoryError } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { isWithinOrSamePath, resolveComparablePath } from '../platform/path-helpers.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { stoppedMs } from '../run-state/stopped-ms.js';
import { writeSecureFile } from './files.js';
import { openRunFolder, PLAN_APPROVED_FILE } from './folder.js';
import { runFolderInvalid } from './path.js';

export interface WriteReportOptions {
  env: NodeJS.ProcessEnv;
  log: EventLogReadOnly;
  runId: string;
  /** Under the cache root; recorded in the report. */
  worktreePath: string;
}

const REPORT_FILE = 'report.md';
const PLANNED_FLOW_ARTIFACTS: readonly string[] = ['plan.md', PLAN_APPROVED_FILE, 'evidence/diff.patch', REPORT_FILE];

/** Paths a run must have before it can end as passed, per flow (NFR-23). Other flows are not defined. */
const REQUIRED_ARTIFACTS: ReadonlyMap<string, readonly string[]> = new Map<string, readonly string[]>([
  ['A', PLANNED_FLOW_ARTIFACTS],
  ['E', PLANNED_FLOW_ARTIFACTS],
  ['H', PLANNED_FLOW_ARTIFACTS],
  ['F', ['review.md', REPORT_FILE]],
]);

/** Known files that are listed when present and not required. */
const OPTIONAL_FILES = ['ticket.json', 'pull_request.json', 'grill.json', 'decisions.md', 'refined-acs.md', 'questions.md', 'mockup.figcraft', 'plan.md', PLAN_APPROVED_FILE, 'evidence/diff.patch', 'review.md', 'review.json'];
/** Optional directories listed when present, even if empty. */
const OPTIONAL_DIRECTORIES = ['context', 'evidence/gates', 'evidence/repro', 'mockup', 'verify'];
/** Folders whose files are all listed when present. */
const OPTIONAL_FOLDERS = ['context', 'evidence/input', 'evidence/gates', 'evidence/repro', 'mockup', 'verify', 'prompts'];

const COST_LABELS = ['reported', 'estimated', 'unlabelled'] as const;
const REQUIRED_LINE = /^- `([^`]+)` \(required\): (present|missing)$/;

type Row = Record<string, SQLOutputValue>;

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Files below `folder`, as sorted paths relative to `root`. Symlinks are skipped. */
function listFiles(root: string, folder: string): string[] {
  try {
    return readdirSync(join(root, folder), { withFileTypes: true })
      .flatMap((entry) => {
        const path = `${folder}/${entry.name}`;
        return entry.isDirectory() ? listFiles(root, path) : entry.isFile() ? [path] : [];
      })
      .sort();
  } catch {
    return [];
  }
}

function asText(value: SQLOutputValue | undefined): string | undefined {
  return jsonText.safeParse(value).data;
}

function worktreeRefusal(worktreePath: string, cacheRoot: string): FactoryError {
  return runFolderInvalid(
    `The worktree path ${worktreePath} is not under the cache root ${cacheRoot}.`,
    'worktreePath',
    `Pass the absolute path of a worktree under ${cacheRoot}.`,
  );
}

/** The worktree must be an absolute path strictly inside the cache root, symlinks resolved. */
function assertWorktreeUnderCache(env: NodeJS.ProcessEnv, worktreePath: string): void {
  const { cacheRoot } = resolveFactoryPaths(env);
  const comparable = resolveComparablePath(worktreePath);
  const comparableCache = resolveComparablePath(cacheRoot);
  if (!isAbsolute(worktreePath) || comparable === comparableCache || !isWithinOrSamePath(comparableCache, comparable)) {
    throw worktreeRefusal(worktreePath, cacheRoot);
  }
}

function readRun(log: EventLogReadOnly, runId: string): Row {
  const row = log.query(
    'SELECT repo, ticket, flow, tier, status, base_commit, config_hash, started_at, ended_at FROM runs WHERE run_id = ?',
    runId,
  )[0];
  if (row === undefined) {
    throw new FactoryError({
      code: 'run_not_found',
      message: `There is no run ${runId} in the event log.`,
      where: runId,
      next: 'Pass the run_id of a run that was recorded in the event log.',
      exitCode: 2,
    });
  }
  return row;
}

/** Distinct role and model pairs from the steps and the events of the run. */
function modelLines(log: EventLogReadOnly, runId: string): string[] {
  const pairs = log.query(
    `SELECT role, model FROM steps WHERE run_id = ? AND model IS NOT NULL
     UNION
     SELECT role, model FROM events WHERE run_id = ? AND model IS NOT NULL
     ORDER BY role, model`,
    runId,
    runId,
  );
  const used = new Set(pairs.map((pair) => asText(pair.role)));
  return [
    ...pairs.map((pair) => `- ${asText(pair.role) ?? 'unspecified role'}: ${String(pair.model)}`),
    ...MODEL_ROLES.filter((role) => !used.has(role)).map((role) => `- ${role}: unused`),
  ];
}

/** Cost per usage source and a total when there is more than one; "missing" when none was recorded. */
function costLines(log: EventLogReadOnly, runId: string): string[] {
  const rows = log.query(
    'SELECT usage_source, SUM(cost_usd) AS total FROM events WHERE run_id = ? AND cost_usd IS NOT NULL GROUP BY usage_source',
    runId,
  );
  const bySource = COST_LABELS.flatMap((label) => {
    const row = rows.find((candidate) => (asText(candidate.usage_source) ?? 'unlabelled') === label);
    return row === undefined ? [] : [{ label, total: Number(row.total) }];
  });
  if (bySource.length === 0) {
    return ['- **Cost:** missing (no cost was recorded for this run)'];
  }
  const lines = bySource.map(({ label, total }) => `- **Cost (${label}):** ${formatUsd(total)}`);
  return bySource.length > 1
    ? [...lines, `- **Cost (total):** ${formatUsd(bySource.reduce((sum, { total }) => sum + total, 0))}`]
    : lines;
}

/** The recorded next action of a stop that is still the run's status (cap reached, cost missing); empty otherwise. */
function nextActionLines(log: EventLogReadOnly, runId: string): string[] {
  const row = log.query(
    `SELECT e.payload_json FROM events e JOIN runs r ON r.run_id = e.run_id
     WHERE e.run_id = ? AND e.type = 'run_stop' AND e.status = r.status ORDER BY e.id DESC LIMIT 1`,
    runId,
  )[0];
  const next = row !== undefined && jsonText.safeParse(row.payload_json).success ? readPayload(row, 'run_stop').next : undefined;
  return next === undefined ? [] : ['## Next action', '', next, ''];
}

/** The newest outcomes row of the run; empty when it has none. */
function outcomeLines(log: EventLogReadOnly, runId: string): string[] {
  const row = log.query(
    'SELECT outcome, reason, note, recorded_at FROM outcomes WHERE run_id = ? ORDER BY id DESC LIMIT 1',
    runId,
  )[0];
  if (row === undefined) return [];
  const reason = asText(row.reason);
  const note = asText(row.note);
  return [
    '## Outcome',
    '',
    `- **Outcome:** ${String(row.outcome)}`,
    ...(reason === undefined ? [] : [`- **Reason:** ${reason}`]),
    ...(note === undefined ? [] : [`- **Note:** ${note}`]),
    `- **Recorded at:** ${String(row.recorded_at)}`,
    '',
  ];
}

/** The builder's latest root cause of a flow E run. */
export function rootCauseOf(log: EventLogReadOnly, runId: string): string | undefined {
  const row = log.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'root_cause' ORDER BY id DESC LIMIT 1", runId)[0];
  return row === undefined ? undefined : readPayload(row, 'root_cause').text;
}

/** The review findings the filter or code dropped, which appear nowhere else; empty when there are none. */
function droppedLines(log: EventLogReadOnly, runId: string): string[] {
  const row = log.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'review_filter' ORDER BY id DESC LIMIT 1", runId)[0];
  if (row === undefined) return [];
  const dropped = readPayload(row, 'review_filter').findings.filter((finding) => finding.decision === 'drop');
  if (dropped.length === 0) return [];
  const lines = dropped.map((finding) => {
    const place = finding.file !== undefined && finding.line !== undefined ? `${finding.file}:${finding.line} ` : '';
    return `- [${finding.severity}] ${place}${finding.text.replace(/\s+/g, ' ')} (dropped: ${finding.reason})`;
  });
  return ['## Dropped findings', '', ...lines, ''];
}

function warningLines(log: EventLogReadOnly, runId: string): string[] {
  const rows = log.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'review_warning' ORDER BY id", runId);
  if (rows.length === 0) return [];
  return ['## Warnings', '', ...rows.map((row) => `- ${readPayload(row, 'review_warning').message}`), ''];
}

/** The mockup verifier's latest result, once verifying has run. */
function mockupLines(log: EventLogReadOnly, runId: string, mockup: string): string[] {
  const verified = log
    .query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'verifier' ORDER BY id DESC", runId)
    .map((row) => readPayload(row, 'verifier'));
  if (verified.length === 0) return [];
  const latest = verified.find((payload) => payload.verifier === 'mockup');
  const result =
    latest !== undefined ? `${latest.status}, vision: ${latest.vision ?? 'not run'}` : isFile(mockup) ? 'not run' : 'skipped, no approved mockup';
  return ['## Mockup', '', `mockup-vs-UI: ${result}`, ''];
}

/** One line per reproduction attempt of a flow E run; empty when it has none. */
function reproLines(log: EventLogReadOnly, runId: string): string[] {
  const rows = log.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'repro' ORDER BY id", runId);
  if (rows.length === 0) return [];
  const lines = rows.map((row) => {
    const { attempt, ok, result, path } = readPayload(row, 'repro');
    return `- Attempt ${attempt}: ${ok ? 'reproduced' : 'not reproduced'}, ${result} (\`${path}\`)`;
  });
  return ['## Reproduction', '', ...lines, ''];
}

/** The rule of the latest `route` event, or "not recorded". */
function routeRule(log: EventLogReadOnly, runId: string): string {
  const row = log.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'route' ORDER BY id DESC LIMIT 1", runId)[0];
  return row === undefined ? 'not recorded' : readPayload(row, 'route').rule;
}

function formatDuration(startedAt: string | undefined, endedAt: string | undefined, pausedMs = 0): string {
  if (startedAt === undefined || endedAt === undefined) {
    return 'not finished (no end time recorded)';
  }
  const ms = Date.parse(endedAt) - Date.parse(startedAt) - pausedMs;
  if (!Number.isFinite(ms) || ms < 0) {
    return 'unknown (the start and end times do not form a duration)';
  }
  const seconds = Math.round(ms / 1000);
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60];
  return h > 0 ? `${h}h ${m}m ${s}s` : m > 0 ? `${m}m ${s}s` : `${s}s`;
}

/** `passed` needs the report first, so a run still in a phase ends at its last event; its `ended_at` is empty or from an earlier stop. */
function activeDuration(log: EventLogReadOnly, runId: string, run: Row): string {
  const startedAt = asText(run.started_at);
  const inPhase = ALL_PHASES.some((phase) => phase === run.status);
  const last = inPhase ? log.query('SELECT started_at FROM events WHERE run_id = ? ORDER BY id DESC LIMIT 1', runId)[0] : undefined;
  const endedAt = asText(last?.started_at ?? run.ended_at);
  const endMs = endedAt === undefined ? NaN : Date.parse(endedAt);
  const paused = Number.isFinite(endMs)
    ? stoppedMs(
        log.query('SELECT started_at, payload_json FROM events WHERE run_id = ? AND type = ? ORDER BY id', runId, 'run_status'),
        endMs,
      )
    : 0;
  return formatDuration(startedAt, endedAt, paused);
}

function artifactLines(folder: string, flow: string): string[] {
  const required = REQUIRED_ARTIFACTS.get(flow);
  if (required === undefined) {
    return [`- No required artifacts are defined for flow "${flow}", so this run cannot pass.`];
  }
  const requiredLines = required.map(
    (path) => `- \`${path}\` (required): ${path === REPORT_FILE || isFile(join(folder, path)) ? 'present' : 'missing'}`,
  );
  const optionalDirectories: string[] = [];
  for (const path of OPTIONAL_DIRECTORIES) {
    if (isDir(join(folder, path))) optionalDirectories.push(`${path}/`);
  }
  const optional = [
    ...OPTIONAL_FILES.filter((path) => !required.includes(path) && isFile(join(folder, path))),
    ...optionalDirectories,
    ...OPTIONAL_FOLDERS.flatMap((path) => listFiles(folder, path)),
  ].sort();
  return [...requiredLines, ...optional.map((path) => `- \`${path}\` (optional): present`)];
}

function renderReport(run: Row, flow: string, folder: string, worktreePath: string, log: EventLogReadOnly, runId: string): string {
  const hash = asText(run.config_hash) ?? '';
  const rootCause = rootCauseOf(log, runId);
  return [
    `# Run report: ${String(run.ticket)}`,
    '',
    `- **Ticket:** ${String(run.ticket)}`,
    `- **Repo:** ${String(run.repo)}`,
    `- **Run id:** ${runId}`,
    '',
    '## Route',
    '',
    `- **Flow:** ${flow}`,
    `- **Tier:** ${asText(run.tier) ?? 'not recorded'}`,
    `- **Rule:** ${routeRule(log, runId)}`,
    '',
    '## Config',
    '',
    `- **Config hash:** ${hash.startsWith('sha256:') ? hash : `sha256:${hash}`}`,
    '',
    '## Models',
    '',
    ...modelLines(log, runId),
    '',
    '## Cost and duration',
    '',
    ...costLines(log, runId),
    `- **Duration:** ${activeDuration(log, runId, run)}`,
    '',
    '## Workspace',
    '',
    `- **Worktree:** ${worktreePath}`,
    `- **Base commit:** ${String(run.base_commit)}`,
    '',
    '## Artifacts',
    '',
    ...artifactLines(folder, flow),
    '',
    ...mockupLines(log, runId, join(folder, 'context', 'mockup.png')),
    ...reproLines(log, runId),
    ...droppedLines(log, runId),
    ...warningLines(log, runId),
    ...(rootCause === undefined ? [] : ['## Root cause', '', rootCause, '']),
    ...outcomeLines(log, runId),
    ...nextActionLines(log, runId),
  ].join('\n');
}

/**
 * Writes `report.md` (mode 0600) into the run folder of the run and returns its path. Reads the
 * event log only: cost, duration, models, config hash and base commit come from it, and the run
 * status is never written. A missing required artifact is listed as `missing`; the report is still
 * written. The run folder must exist; `worktreePath` must be inside the cache root.
 */
export function writeReport(options: WriteReportOptions): string {
  const { env, log, runId, worktreePath } = options;
  assertWorktreeUnderCache(env, worktreePath);
  const run = readRun(log, runId);
  const scoped = openRunFolder(env, { repo: String(run.repo), ticket: String(run.ticket) }).run(runId);
  const folder = scoped.require();
  const path = scoped.report.path;
  writeSecureFile(path, renderReport(run, String(run.flow), folder, worktreePath, log, runId));
  return path;
}

/**
 * True only when the report in `runFolder` records a flow with a defined required list, lists every
 * required artifact of that flow as present, and every one of them is still a file on disk. A
 * missing or unreadable report, an unknown flow, a stale `missing` entry or a deleted file gives false.
 */
export function canPassFromReport(runFolder: string): boolean {
  const reportPath = join(runFolder, REPORT_FILE);
  if (!isFile(reportPath)) {
    return false;
  }
  const text = readFileSync(reportPath, 'utf8');
  const flow = /^- \*\*Flow:\*\* (.+)$/m.exec(text)?.[1]?.trim();
  const required = flow === undefined ? undefined : REQUIRED_ARTIFACTS.get(flow);
  if (required === undefined) {
    return false;
  }
  const lines = text.split('\n');
  const start = lines.indexOf('## Artifacts');
  const section = start === -1 ? [] : lines.slice(start + 1);
  const end = section.findIndex((line) => line.startsWith('#'));
  const recorded = new Map(
    (end === -1 ? section : section.slice(0, end)).flatMap((line) => {
      const match = REQUIRED_LINE.exec(line);
      return match?.[1] === undefined ? [] : [[match[1], match[2]] as const];
    }),
  );
  return required.every((path) => recorded.get(path) === 'present' && isFile(join(runFolder, path)));
}
