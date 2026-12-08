import { readFileSync } from 'node:fs';

import { EXIT_CODES } from '../cli/exit-codes.js';
import { normaliseOrigin } from '../config/origin.js';
import type { Config } from '../config/schema.js';
import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError } from '../platform/errors.js';
import type { CodeHost, PullRequest } from '../ports/code-host.js';
import { collectSecretValues, redactText } from '../redaction/redact.js';
import { readTicketSnapshot } from '../run-folder/intake.js';
import { writeReport } from '../run-folder/report.js';
import { transition } from '../run-state/transition.js';
import { runGit } from '../worktree/git.js';

interface OpenedPullRequestData {
  run_id: string;
  ticket: string;
  status: 'passed';
  number: number;
  url: string;
  branch: string;
}

export interface OpenedPullRequest {
  message: string;
  data: OpenedPullRequestData;
}

interface CriterionCheck {
  ac: number;
  test?: string;
  manual?: string;
}

interface RunOpeningPrOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  log: EventLog;
  reader: EventLogReadOnly;
  repo: string;
  ticket: string;
  runId: string;
  config: Config;
  checkout: string;
  worktree: string;
  planPath: string;
  checks: readonly CriterionCheck[];
  codeHost: CodeHost;
}

/** One stored check row. `note` is undefined when the row has none. */
interface StoredCheck {
  gate: string;
  item: string;
  ok: boolean;
  note: string | undefined;
}

const GATE_NAMES: readonly string[] = ['lint', 'typecheck', 'test', 'build', 'e2e'];

/** The draft branch for one run. The whole run id, so two runs of one ticket do not share a ref. */
export function draftBranch(ticket: string, runId: string): string {
  return `factory/${ticket}-${runId}`;
}

/** The plan's first paragraph after the front matter, skipping headings; the ticket summary when there is none. */
function planSummary(markdown: string, fallback: string): string {
  const close = markdown.startsWith('---\n') ? markdown.indexOf('\n---\n', 3) : -1;
  const rest = close === -1 ? markdown : markdown.slice(close + 5);
  const block = rest
    .split('\n\n')
    .map((part) => part.trim())
    .find((part) => part !== '' && !part.startsWith('#'));
  return block ?? fallback;
}

function storedChecks(reader: EventLogReadOnly, runId: string): StoredCheck[] {
  return reader
    .query(
      'SELECT c.gate, c.item, c.ok, c.note FROM check_rows c JOIN events e ON e.id = c.event_id WHERE e.run_id = ? ORDER BY c.id',
      runId,
    )
    .map((row) => ({
      gate: String(row.gate),
      item: String(row.item),
      ok: Number(row.ok) === 1,
      note: row.note === null ? undefined : String(row.note),
    }));
}

/** The latest row's verdict: `missing` with no row, `met` when ok, else its note or `unmet`. */
function cellOf(row: StoredCheck | undefined): string {
  if (row === undefined) return 'missing';
  return row.ok ? 'met' : (row.note ?? 'unmet');
}

function reviewLines(reader: EventLogReadOnly, runId: string): string[] {
  const row = reader.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'review' ORDER BY id DESC LIMIT 1", runId)[0];
  if (row === undefined) return ['Verdict: missing', 'Outcome: missing', 'Problems: none'];
  const review = readPayload(row, 'review');
  return [`Verdict: ${review.verdict}`, `Outcome: ${review.outcome}`, `Problems: ${review.problems.length === 0 ? 'none' : review.problems.join(', ')}`];
}

function pullRequestBody(options: RunOpeningPrOptions, summary: string): string {
  const { reader, runId, ticket } = options;
  const rows = storedChecks(reader, runId);
  const latest = (gate: string, item: string): StoredCheck | undefined =>
    rows.filter((row) => row.gate === gate && row.item === item).at(-1);
  const criteria = options.checks.map(
    (check) => `| ${check.ac} | ${check.test ?? check.manual ?? ''} | ${cellOf(latest('ac_check', `ac-${check.ac}`))} | ${cellOf(latest('review', `ac-${check.ac}`))} |`,
  );
  const gates = GATE_NAMES.flatMap((name) => {
    const row = rows.filter((candidate) => candidate.gate === name).at(-1);
    return row === undefined ? [] : [`| ${row.gate} | ${row.item} | ${row.ok} | ${row.note ?? ''} |`];
  });
  return [
    `# ${ticket}`,
    '',
    planSummary(readFileSync(options.planPath, 'utf8'), summary),
    '',
    '## Acceptance criteria',
    '',
    '| ac | check | verifier | review |',
    '| --- | --- | --- | --- |',
    ...criteria,
    '',
    '## Gates',
    '',
    '| gate | item | ok | note |',
    '| --- | --- | --- | --- |',
    ...gates,
    '',
    '## Review',
    '',
    ...reviewLines(reader, runId),
    '',
    '## Report',
    '',
    'report.md',
    '',
  ].join('\n');
}

/**
 * Commits the worktree, pushes `factory/<ticket>-<run-id>` (the whole run id) to the work repo's origin and opens one draft pull request, then
 * records `draft_pr`, writes the report and moves the run to `passed`. A failed commit, a missing origin, a failed
 * push or a failed open moves the run to `needs_human` and throws; nothing later than the failure is attempted.
 */
export async function runOpeningPr(options: RunOpeningPrOptions): Promise<OpenedPullRequest> {
  const { env, deps, log, reader, repo, ticket, runId, worktree, codeHost } = options;
  const branch = draftBranch(ticket, runId);

  function stop(code: string, message: string, where: string): never {
    transition({ env, deps, log, reader }, runId, 'needs_human');
    log.appendEvent({ run_id: runId, type: 'run_stop', status: 'needs_human', payload: { next: message } });
    writeReport({ env, log: reader, runId, worktreePath: worktree });
    throw new FactoryError({
      code,
      message,
      where,
      next: message,
      nextCommand: `factory status ${ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }

  const snapshot = readTicketSnapshot({ env, repo, ticket });
  if (snapshot === undefined) {
    stop('pr_commit_failed', `Run ${runId} has no ticket.json, so nothing was committed and branch ${branch} was not pushed.`, 'ticket.json');
  }
  const summary = snapshot.ticket.summary.trim();
  if (summary === '') {
    stop('pr_commit_failed', `Ticket ${ticket} has an empty summary, so nothing was committed and branch ${branch} was not pushed.`, 'commit');
  }

  const added = runGit(env, worktree, ['add', '-A'], { profile: 'user' });
  if (!added.ok) stop('pr_commit_failed', `git add failed for ${ticket} on ${branch}: ${added.stderr}`, 'commit');
  const committed = runGit(env, worktree, ['commit', '-m', `feat(${ticket}): ${summary}`], { profile: 'user' });
  if (!committed.ok) stop('pr_commit_failed', `git commit failed for ${ticket} on ${branch}: ${committed.stderr}`, 'commit');

  const origin = runGit(env, options.checkout, ['remote', 'get-url', 'origin'], { profile: 'user' });
  if (!origin.ok || origin.stdout === '') {
    stop('pr_remote_missing', `Committed ${ticket} on ${branch}, but the work repo has no origin, so nothing was pushed.`, 'origin');
  }
  const slug = normaliseOrigin(origin.stdout);
  if (slug === undefined) {
    stop('pr_remote_invalid', `Committed ${ticket} on ${branch}, but origin ${origin.stdout} is not a code-host URL, so nothing was pushed.`, 'origin');
  }

  try {
    await codeHost.push({ repo: slug, branch, worktree, remote: origin.stdout });
  } catch (error) {
    const code = error instanceof FactoryError ? error.code : 'error';
    const text = error instanceof Error ? error.message : String(error);
    stop('pr_push_failed', `Push of ${branch} for ${ticket} failed (${code}): ${text}`, 'CodeHost.push');
  }

  let pullRequest: PullRequest;
  try {
    const body = redactText(pullRequestBody(options, summary), collectSecretValues(env));
    pullRequest = await codeHost.openDraftPr({ repo: slug, branch, base: options.config.base_branch, title: `${ticket}: ${summary}`, body });
  } catch (error) {
    const code = error instanceof FactoryError ? error.code : 'error';
    const text = error instanceof Error ? error.message : String(error);
    stop('pr_open_failed', `Opened nothing for ${ticket}: push of ${branch} succeeded, then open failed (${code}): ${text}`, 'CodeHost.openDraftPr');
  }

  log.appendEvent({ run_id: runId, type: 'draft_pr', payload: { number: pullRequest.number, url: pullRequest.url } });
  writeReport({ env, log: reader, runId, worktreePath: worktree });
  transition({ env, deps, log, reader }, runId, 'passed');
  return {
    message: `Opened draft PR #${pullRequest.number} for ${ticket} (run ${runId}) on ${branch}: ${pullRequest.url}.`,
    data: { run_id: runId, ticket, status: 'passed', number: pullRequest.number, url: pullRequest.url, branch },
  };
}
