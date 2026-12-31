import { readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { SQLOutputValue } from 'node:sqlite';

import { MODEL_ROLES } from '../config/models.js';
import { formatUsd } from '../cost/format.js';
import { openRunHistory } from '../event-log/history.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload, readPresentPayload } from '../event-log/payloads.js';
import { isPhase } from '../event-log/schema.js';
import { GATE_ORDER } from '../gates/suite.js';
import { planParts } from '../plan/contract.js';
import { FactoryError } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { isWithinOrSamePath, resolveComparablePath } from '../platform/path-helpers.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { partProgress } from '../run-state/part-progress.js';
import { builtParts, stackText } from '../run-state/parts.js';
import { runDuration } from '../run-state/run-duration.js';
import { cellOf, storedChecks } from '../run-state/stored-checks.js';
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
const OPTIONAL_DIRECTORIES = ['context', 'evidence/gates', 'evidence/repro', 'mockup', 'verify', 'explore'];
/** Folders whose files are all listed when present. */
const OPTIONAL_FOLDERS = ['context', 'evidence/input', 'evidence/gates', 'evidence/repro', 'mockup', 'verify', 'explore', 'prompts'];

const COST_LABELS = ['reported', 'estimated', 'unlabelled'] as const;
const REQUIRED_LINE = /^- `([^`]+)` \(required\): (present|missing)$/;

type Row = Record<string, SQLOutputValue>;
type RunFolderRun = ReturnType<ReturnType<typeof openRunFolder>['run']>;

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
function nextActionLines(log: EventLogReadOnly, runId: string, status: string): string[] {
  const next = readPresentPayload(openRunHistory(log, runId).latestStop(status), 'run_stop')?.next;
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

/** The dollars of some events with where they come from, or "missing" when none has a cost. */
function costOf(events: readonly Row[]): string {
  const priced = events.filter((event) => event.cost_usd !== null);
  if (priced.length === 0) return 'missing';
  const sources = COST_LABELS.filter((label) => priced.some((event) => (asText(event.usage_source) ?? 'unlabelled') === label));
  return `${formatUsd(priced.reduce((sum, event) => sum + Number(event.cost_usd), 0))} (${sources.join(' + ')})`;
}

/** One section per plan part, then the cost of the steps outside the parts and how the pull requests are linked. Empty for a plan with one part, and before the build. */
function partLines(log: EventLogReadOnly, runId: string, run: Row, files: Pick<RunFolderRun, 'plan' | 'pack'>): string[] {
  const events = log.query('SELECT id, type, step, started_at, ended_at, cost_usd, usage_source, payload_json FROM events WHERE run_id = ? ORDER BY id', runId);
  const parts = partProgress({ events, status: String(run.status), endedAt: endOf(log, runId, run), planned: planParts(files.plan.read() ?? '') });
  if (parts.length === 0) return [];
  const spans = builtParts(log, runId);
  const texts = new Map(files.pack.read()?.criteria.map(({ ac, text }) => [ac, text.replace(/\s+/g, ' ')]));
  const stack = events.filter((event) => event.type === 'pr_stack').at(-1);
  const outside = events.filter((event) => !parts.some((part) => part.events.includes(event)));
  return [
    ...parts.flatMap((part) => {
      const span = spans.find((candidate) => candidate.part === part.part);
      const checks = span === undefined ? [] : storedChecks(log, runId, span);
      const latest = (item: string) => checks.filter((check) => check.item === item).at(-1);
      const gates = GATE_ORDER.flatMap((name) => {
        const row = latest(`gates.${name}`);
        return row === undefined ? [] : [`${name} ${row.ok ? 'passed' : 'failed'}`];
      });
      return [
        `## Part ${part.part} of ${part.total}: ${part.title}`,
        '',
        `- **Status:** ${part.state}`,
        '- **Criteria:**',
        ...part.criteria.map((ac) => {
          const check = checks.filter(({ gate, item }) => gate === 'ac_check' && item === `ac-${ac}`).at(-1);
          return `  - ${ac}. ${texts.get(ac) ?? 'text not recorded'}: ${check === undefined ? 'not checked' : cellOf(check)}`;
        }),
        `- **Gates:** ${gates.length === 0 ? 'not run' : gates.join(', ')}`,
        `- **Fix loops:** ${part.fixLoops}`,
        `- **Cost:** ${part.duration === undefined ? 'none' : costOf(part.events)}`,
        `- **Duration:** ${part.duration ?? 'not started'}`,
        `- **Pull request:** ${part.pr === undefined ? 'none' : `#${part.pr.number}${part.pr.url === undefined ? '' : ` ${part.pr.url}`}`}`,
        '',
      ];
    }),
    ...(outside.some((event) => event.cost_usd !== null) ? ['## Outside the parts', '', `- **Cost:** ${costOf(outside)}`, ''] : []),
    ...(stack === undefined ? [] : ['## Pull requests', '', stackText(readPayload(stack, 'pr_stack').number), '']),
  ];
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

/** `passed` needs the report first, so a run still in a phase ends at its last event; its `ended_at` is empty or from an earlier stop. */
function endOf(log: EventLogReadOnly, runId: string, run: Row): string | null {
  const last = isPhase(String(run.status)) ? log.query('SELECT started_at FROM events WHERE run_id = ? ORDER BY id DESC LIMIT 1', runId)[0] : undefined;
  return asText(last?.started_at ?? run.ended_at) ?? null;
}

function activeDuration(log: EventLogReadOnly, runId: string, run: Row): string {
  const statusRows = log.query('SELECT started_at, payload_json FROM events WHERE run_id = ? AND type = ? ORDER BY id', runId, 'run_status');
  return runDuration(asText(run.started_at) ?? null, endOf(log, runId, run), statusRows);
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

function renderReport(run: Row, files: RunFolderRun, folder: string, worktreePath: string, log: EventLogReadOnly, runId: string): string {
  const flow = String(run.flow);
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
    ...partLines(log, runId, run, files),
    '## Cost and duration',
    '',
    ...costLines(log, runId),
    `- **Duration:** ${activeDuration(log, runId, run)}`,
    '',
    '## Workspace',
    '',
    `- **Worktree:** ${worktreePath}`,
    `- **Base commit:** ${openRunHistory(log, runId).worktree(readPresentPayload)?.base_commit ?? String(run.base_commit)}`,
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
    ...nextActionLines(log, runId, String(run.status)),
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
  writeSecureFile(path, renderReport(run, scoped, folder, worktreePath, log, runId));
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
