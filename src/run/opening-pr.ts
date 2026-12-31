import { readFileSync } from 'node:fs';

import { EXIT_CODES } from '../cli/exit-codes.js';
import { normaliseOrigin } from '../config/origin.js';
import type { Config } from '../config/schema.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload, type EventPayload } from '../event-log/payloads.js';
import { GATE_ORDER } from '../gates/suite.js';
import { FactoryError } from '../platform/errors.js';
import { acCheckText, type AcCheck } from '../plan/contract.js';
import type { CodeHost, PullRequest } from '../ports/code-host.js';
import { collectSecretValues, redactText } from '../redaction/redact.js';
import { openRunFolder } from '../run-folder/folder.js';
import { readTicketSnapshot } from '../run-folder/intake.js';
import { rootCauseOf, writeReport } from '../run-folder/report.js';
import { assertNotKilled } from '../run-state/transition.js';
import { stop as stopRun, type Run } from '../session/run.js';
import { runGit } from '../worktree/git.js';
import { requireWorktree } from '../worktree/handle.js';
import { commitLastPart } from './part-commit.js';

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

interface RunOpeningPrInput {
  config: Config;
  checkout: string;
  codeHost: CodeHost;
  checks: readonly AcCheck[];
}

/** One stored check row. `note` is undefined when the row has none. */
interface StoredCheck {
  gate: string;
  item: string;
  ok: boolean;
  note: string | undefined;
}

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

/** Flow E: why the bug happened, and the test that failed before the fix and passes after it. */
function bugLines(reader: EventLogReadOnly, runId: string, green: StoredCheck | undefined): string[] {
  const row = reader.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'repro' AND status = 'ok' ORDER BY id DESC LIMIT 1", runId)[0];
  const red = row === undefined ? undefined : readPayload(row, 'repro');
  return [
    '## Root cause',
    '',
    rootCauseOf(reader, runId) ?? 'missing',
    '',
    '## Regression test',
    '',
    `\`${red?.test ?? 'missing'}\``,
    '',
    red === undefined ? '- Before the fix: missing' : `- Before the fix: failed on the base commit (exit ${red.exit_code}, attempt ${red.attempt})`,
    green?.ok === true ? `- With the fix: passes now (${green.note})` : `- With the fix: ${cellOf(green)}`,
    '',
  ];
}

/** The mockup and the screenshot that passed, by their path in the run folder. Empty for a run without a mockup. */
function screenshotLines(reader: EventLogReadOnly, runId: string): string[] {
  const row = reader.query(
    "SELECT payload_json FROM events WHERE run_id = ? AND type = 'verifier' AND json_extract(payload_json, '$.verifier') = 'mockup' ORDER BY id DESC LIMIT 1",
    runId,
  )[0];
  if (row === undefined) return [];
  const { status, screenshot, vision } = readPayload(row, 'verifier');
  return [
    '## UI screenshots',
    '',
    // Plain paths: the files stay on the machine that ran the factory, so a link would not open on the code host.
    `- Approved mockup: \`runs/${runId}/verify/mockup.png\``,
    `- UI: \`runs/${runId}/${screenshot ?? 'verify/'}\``,
    `- mockup-vs-UI: ${status}, vision: ${vision ?? 'not run'}`,
    '',
  ];
}

/** The latest check only: a later skip replaces the verdicts of an earlier one, and one from before the last review was of other code. */
function latestExplorer(reader: EventLogReadOnly, runId: string): EventPayload<'explorer'> | undefined {
  const row = reader.query("SELECT type, payload_json FROM events WHERE run_id = ? AND type IN ('explorer', 'review') ORDER BY id DESC LIMIT 1", runId)[0];
  return row?.type !== 'explorer' ? undefined : readPayload(row, 'explorer');
}

/**
 * The note was written by a model that read the app's pages. A code span keeps GitHub from rendering HTML, mentions,
 * links and images in it. A backtick would end the span and a `|` the table cell, so both are replaced.
 */
function explorerCell(explorer: EventPayload<'explorer'> | undefined, ac: number): string {
  if (explorer === undefined) return 'no result';
  if (explorer.skipped !== undefined) return 'skipped';
  const found = explorer.verdicts.find((verdict) => verdict.ac === ac);
  if (found === undefined) return 'missing';
  const note = found.note.replace(/\s+/g, ' ').replaceAll('`', "'").replaceAll('|', '¦');
  return note === '' ? found.verdict : `${found.verdict}: \`${note}\``;
}

/** A GitHub warning for the broken criteria, so that a reviewer sees them first. */
function brokenLines(explorer: EventPayload<'explorer'> | undefined): string[] {
  const broken = (explorer?.verdicts ?? []).filter(({ verdict }) => verdict === 'broken').map(({ ac }) => `ac-${ac}`);
  if (broken.length === 0) return [];
  return ['> [!WARNING]', `> The explorer saw ${broken.join(', ')} broken in the running app. The run did not stop for it.`, ''];
}

/** Why there is no check, or the files of the check by their path in the run folder, like the screenshots. */
function explorerLines(explorer: EventPayload<'explorer'> | undefined, runId: string): string[] {
  if (explorer === undefined) return ['## Explorer', '', 'This run has no explorer result.', ''];
  if (explorer.skipped !== undefined) return ['## Explorer', '', `Skipped: ${explorer.skipped}`, ''];
  return ['## Explorer', '', ...(explorer.evidence ?? []).map((path) => `- \`runs/${runId}/${path}\``), ''];
}

function pullRequestBody(run: Run, checks: readonly AcCheck[], planPath: string, summary: string): string {
  const reader = run.context.reader;
  const runId = run.runId;
  const ticket = run.ticket;
  const rows = storedChecks(reader, runId);
  const latest = (gate: string, item: string): StoredCheck | undefined =>
    rows.filter((row) => row.gate === gate && row.item === item).at(-1);
  const explorer = latestExplorer(reader, runId);
  const criteria = checks.map(
    // A bare `|` or a newline would move the verdicts to another column.
    (check) => `| ${check.ac} | ${acCheckText(check).replace(/\s+/g, ' ').replaceAll('|', '\\|')} | ${cellOf(latest('ac_check', `ac-${check.ac}`))} | ${cellOf(latest('review', `ac-${check.ac}`))} | ${explorerCell(explorer, check.ac)} |`,
  );
  const gates = GATE_ORDER.flatMap((name) => {
    const row = rows.filter((candidate) => candidate.gate === name && candidate.item === `gates.${name}`).at(-1);
    return row === undefined ? [] : [`| ${row.gate} | ${row.item} | ${row.ok} | ${row.note ?? ''} |`];
  });
  return [
    `# ${ticket}`,
    '',
    ...brokenLines(explorer),
    planSummary(readFileSync(planPath, 'utf8'), summary),
    '',
    ...(run.flow === 'E' ? bugLines(reader, runId, latest('repro', 'repro-green')) : []),
    '## Acceptance criteria',
    '',
    '| ac | check | verifier | review | explorer |',
    '| --- | --- | --- | --- | --- |',
    ...criteria,
    '',
    '## Gates',
    '',
    '| gate | item | ok | note |',
    '| --- | --- | --- | --- |',
    ...gates,
    '',
    ...screenshotLines(reader, runId),
    ...explorerLines(explorer, runId),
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
 * Commits the worktree (with several plan parts: the last one, since the others are committed), pushes `factory/<ticket>-<run-id>` (the whole run id) to the work repo's origin and opens one draft pull request, then
 * records `draft_pr`, writes the report and moves the run to `passed`. A failed commit, a missing origin, a failed
 * push or a failed open moves the run to `needs_human` and throws; nothing later than the failure is attempted, and a
 * resume does the steps again: a commit, a push or a pull request that is already there is kept. A run
 * that was killed throws `run_killed` before the commit, the push and the open.
 */
export async function runOpeningPr(run: Run, input: RunOpeningPrInput): Promise<OpenedPullRequest> {
  const { env, log, reader } = run.context;
  const { repo, ticket, runId } = run;
  const tree = requireWorktree(run.context, run.runId, run.ticket);
  const planPath = openRunFolder(env, { repo, ticket }).run(runId).plan.path;
  const branch = draftBranch(ticket, runId);

  function stop(code: string, message: string, where: string, next = `${message} Fix the cause, then run factory resume ${ticket}.`): never {
    stopRun(run, 'needs_human', { next, worktreePath: tree.path });
    throw new FactoryError({
      code,
      message,
      where,
      next,
      nextCommand: `factory status ${ticket}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }

  const snapshot = readTicketSnapshot({ env, repo, ticket, runId });
  // The ticket is not read again on a resume, so these two do not name one.
  if (snapshot === undefined) {
    const message = `Run ${runId} has no ticket.json, so nothing was committed and branch ${branch} was not pushed.`;
    stop('pr_commit_failed', message, 'ticket.json', message);
  }
  const summary = snapshot.ticket.summary.trim();
  if (summary === '') {
    const message = `Ticket ${ticket} has an empty summary, so nothing was committed and branch ${branch} was not pushed.`;
    stop('pr_commit_failed', message, 'commit', message);
  }

  const type = run.flow === 'E' ? 'fix' : run.flow === 'H' ? 'chore' : undefined;
  assertNotKilled(run.context, runId);
  commitLastPart(run);
  const committed = run.part() !== undefined ? ({ ok: true } as const) : tree.commitAll(`${type ?? 'feat'}(${ticket}): ${summary}`);
  if (!committed.ok) {
    const command = committed.step === 'add' ? 'git add' : 'git commit';
    stop('pr_commit_failed', `${command} failed for ${ticket} on ${branch}: ${committed.stderr}`, 'commit');
  }

  const origin = runGit(env, input.checkout, ['remote', 'get-url', 'origin'], { profile: 'user' });
  if (!origin.ok || origin.stdout === '') {
    stop('pr_remote_missing', `Committed ${ticket} on ${branch}, but the work repo has no origin, so nothing was pushed.`, 'origin');
  }
  const slug = normaliseOrigin(origin.stdout);
  if (slug === undefined) {
    stop('pr_remote_invalid', `Committed ${ticket} on ${branch}, but origin ${origin.stdout} is not a code-host URL, so nothing was pushed.`, 'origin');
  }

  assertNotKilled(run.context, runId);
  try {
    await input.codeHost.push({ repo: slug, branch, worktree: tree.path, remote: origin.stdout });
  } catch (error) {
    const code = error instanceof FactoryError ? error.code : 'error';
    const text = error instanceof Error ? error.message : String(error);
    stop('pr_push_failed', `Push of ${branch} for ${ticket} failed (${code}): ${text}`, 'CodeHost.push');
  }

  assertNotKilled(run.context, runId);
  let pullRequest: PullRequest;
  try {
    const body = redactText(pullRequestBody(run, input.checks, planPath, summary), collectSecretValues(env));
    pullRequest = await input.codeHost.openDraftPr({ repo: slug, branch, base: input.config.base_branch, title: type === undefined ? `${ticket}: ${summary}` : `${type}(${ticket}): ${summary}`, body });
  } catch (error) {
    const code = error instanceof FactoryError ? error.code : 'error';
    const text = error instanceof Error ? error.message : String(error);
    stop('pr_open_failed', `Opened nothing for ${ticket}: push of ${branch} succeeded, then open failed (${code}): ${text}`, 'CodeHost.openDraftPr');
  }

  log.appendEvent({ run_id: runId, type: 'draft_pr', payload: { number: pullRequest.number, url: pullRequest.url } });
  writeReport({ env, log: reader, runId, worktreePath: tree.path });
  run.transition('passed');
  return {
    message: `Opened draft PR #${pullRequest.number} for ${ticket} (run ${runId}) on ${branch}: ${pullRequest.url}.`,
    data: { run_id: runId, ticket, status: 'passed', number: pullRequest.number, url: pullRequest.url, branch },
  };
}
