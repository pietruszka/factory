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
import type { ApprovedPlan } from '../run-state/approved-plan.js';
import { builtParts, draftPrs, stackText, type BuiltPart } from '../run-state/parts.js';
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
  /** Only for a plan with several parts, bottom first. The fields above are then those of the last one. */
  pull_requests?: ReadonlyArray<{ part: number; title: string; number: number; url: string; branch: string }>;
  /** Whether the code host linked them as a stack. */
  stacked?: boolean;
}

export interface OpenedPullRequest {
  message: string;
  data: OpenedPullRequestData;
}

interface RunOpeningPrInput {
  config: Config;
  checkout: string;
  codeHost: CodeHost;
  plan: Pick<ApprovedPlan, 'checks' | 'parts'>;
}

/** One stored check row. `note` is undefined when the row has none. */
interface StoredCheck {
  gate: string;
  item: string;
  ok: boolean;
  note: string | undefined;
}

/** The draft branch of one run, or of one part of its plan. The whole run id, so two runs of one ticket do not share a ref. */
export function draftBranch(ticket: string, runId: string, part?: number): string {
  return `factory/${ticket}-${runId}${part === undefined ? '' : `-part-${part}`}`;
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

/** The event ids a pull request speaks for: those of its plan part, or all of them. */
type Span = Pick<BuiltPart, 'from' | 'until'>;
const WHOLE_RUN: Span = { from: 0, until: Number.MAX_SAFE_INTEGER };

function storedChecks(reader: EventLogReadOnly, runId: string, { from, until }: Span): StoredCheck[] {
  return reader
    .query(
      'SELECT c.gate, c.item, c.ok, c.note FROM check_rows c JOIN events e ON e.id = c.event_id WHERE e.run_id = ? AND e.id > ? AND e.id < ? ORDER BY c.id',
      runId,
      from,
      until,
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

function reviewLines(reader: EventLogReadOnly, runId: string, { from, until }: Span): string[] {
  const row = reader.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'review' AND id > ? AND id < ? ORDER BY id DESC LIMIT 1", runId, from, until)[0];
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
function brokenLines(explorer: EventPayload<'explorer'> | undefined, checks: readonly AcCheck[]): string[] {
  const broken = (explorer?.verdicts ?? []).filter(({ ac, verdict }) => verdict === 'broken' && checks.some((check) => check.ac === ac)).map(({ ac }) => `ac-${ac}`);
  if (broken.length === 0) return [];
  return ['> [!WARNING]', `> The explorer saw ${broken.join(', ')} broken in the running app. The run did not stop for it.`, ''];
}

/** Why there is no check, or the files of the check by their path in the run folder, like the screenshots. */
function explorerLines(explorer: EventPayload<'explorer'> | undefined, runId: string): string[] {
  if (explorer === undefined) return ['## Explorer', '', 'This run has no explorer result.', ''];
  if (explorer.skipped !== undefined) return ['## Explorer', '', `Skipped: ${explorer.skipped}`, ''];
  return ['## Explorer', '', ...(explorer.evidence ?? []).map((path) => `- \`runs/${runId}/${path}\``), ''];
}

/** What the part delivers and its place in the stack. `opened` are the pull requests below it. */
function partLines(part: PartDraft, parts: readonly PartDraft[], base: string, opened: readonly PullRequest[]): string[] {
  const list = parts.map(({ part: n, title }, index) => {
    const below = opened[index];
    return `${n}. ${title}${n === part.part ? ' (this pull request)' : below === undefined ? '' : ` (#${below.number})`}`;
  });
  return [
    `## Part ${part.part} of ${part.total}: ${part.title}`,
    '',
    part.goal,
    '',
    `This pull request holds only this part and targets \`${base}\`. The parts, bottom first:`,
    '',
    ...list,
    '',
  ];
}

/** The body for the whole run, or for one plan part: then `checks` are its criteria, `span` its events and `lines` its `partLines`. */
function pullRequestBody(run: Run, checks: readonly AcCheck[], planPath: string, summary: string, part?: { span: Span; last: boolean; lines: readonly string[] }): string {
  const span = part?.span ?? WHOLE_RUN;
  const reader = run.context.reader;
  const runId = run.runId;
  const ticket = run.ticket;
  const rows = storedChecks(reader, runId, span);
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
    ...brokenLines(explorer, checks),
    planSummary(readFileSync(planPath, 'utf8'), summary),
    '',
    ...(part?.lines ?? []),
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
    // The mockup belongs to the whole ticket, and is checked with the last part.
    ...(part?.last === false ? [] : screenshotLines(reader, runId)),
    ...explorerLines(explorer, runId),
    '## Review',
    '',
    ...reviewLines(reader, runId, span),
    '',
    '## Report',
    '',
    'report.md',
    '',
  ].join('\n');
}

/** A committed plan part with what its pull request says about it. */
interface PartDraft extends BuiltPart {
  goal: string;
  checks: readonly AcCheck[];
}

/** One pull request to open. `commit` is undefined for HEAD of the worktree. */
interface Draft {
  part: PartDraft | undefined;
  branch: string;
  base: string;
  commit: string | undefined;
}

/** The committed parts of the plan. Empty for a plan with one part. Throws when a part is not committed: the run cannot be in `opening_pr` then. */
function partDrafts(run: Run, { checks, parts }: RunOpeningPrInput['plan']): PartDraft[] {
  const built = builtParts(run.context.reader, run.runId);
  if (built.length === 0) return [];
  return parts.map((own, index) => {
    const part = built[index];
    if (part?.commit === undefined) throw new Error(`Part ${index + 1} of run ${run.runId} has no commit.`);
    return { ...part, goal: own.goal, checks: checks.filter(({ ac }) => own.criteria.includes(ac)) };
  });
}

/**
 * Commits the worktree (with several plan parts: the last one, since the others are committed), pushes `factory/<ticket>-<run-id>` (the whole run id) to the work repo's origin and opens one draft pull request, then
 * records `draft_pr`, writes the report and moves the run to `passed`. With several plan parts it pushes one branch per part,
 * `factory/<ticket>-<run-id>-part-<n>`, opens one draft per part, each on the branch of the part before it, and links them as a stack (`pr_stack`).
 * A code host without stacks is not a failure. A failed commit, a missing origin, a failed
 * push, open or link moves the run to `needs_human` and throws; nothing later than the failure is attempted, and a
 * resume does the steps again: a commit, a push, a pull request or a stack that is already there is kept. A run
 * that was killed throws `run_killed` before the commit, each push, each open and the link.
 */
export async function runOpeningPr(run: Run, input: RunOpeningPrInput): Promise<OpenedPullRequest> {
  const { env, log, reader } = run.context;
  const { repo, ticket, runId } = run;
  const { codeHost } = input;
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
  const parts = partDrafts(run, input.plan);
  const last = parts.at(-1);
  // After the commit of the last part this only takes what a person fixed by hand before a resume.
  const committed = tree.commitAll(`${type ?? 'feat'}(${ticket}): ${last === undefined ? summary : `${last.title} (part ${last.part} of ${last.total})`}`);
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

  const drafts: readonly Draft[] =
    last === undefined
      ? [{ part: undefined, branch, base: input.config.base_branch, commit: undefined }]
      : parts.map((part) => ({
          part,
          branch: draftBranch(ticket, runId, part.part),
          base: part.part === 1 ? input.config.base_branch : draftBranch(ticket, runId, part.part - 1),
          commit: part === last ? undefined : part.commit,
        }));

  // All of them before the first open, and again on a resume: a branch that is already there stays as it is.
  for (const draft of drafts) {
    assertNotKilled(run.context, runId);
    await orStop(
      () => codeHost.push({ repo: slug, branch: draft.branch, worktree: tree.path, remote: origin.stdout, ...(draft.commit !== undefined && { commit: draft.commit }) }),
      (cause) => stop('pr_push_failed', `Push of ${draft.branch} for ${ticket} failed ${cause}`, 'CodeHost.push'),
    );
  }

  const secrets = collectSecretValues(env);
  const saved = last === undefined ? [] : draftPrs(reader, runId).drafts;
  const opened: PullRequest[] = [];
  for (const { part, branch: head, base } of drafts) {
    const before = part && saved.find((candidate) => candidate.part === part.part);
    if (before?.url !== undefined) {
      opened.push({ number: before.number, title: '', url: before.url, headBranch: head });
      continue;
    }
    assertNotKilled(run.context, runId);
    const open = (): Promise<PullRequest> => {
      const body =
        part === undefined
          ? pullRequestBody(run, input.plan.checks, planPath, summary)
          : pullRequestBody(run, part.checks, planPath, summary, { span: part, last: part === last, lines: partLines(part, parts, base, opened) });
      const title =
        part === undefined
          ? `${type === undefined ? ticket : `${type}(${ticket})`}: ${summary}`
          : redactText(`${ticket}: ${part.title} (part ${part.part} of ${part.total})`, secrets);
      return codeHost.openDraftPr({ repo: slug, branch: head, base, title, body: redactText(body, secrets) });
    };
    const pullRequest = await orStop(open, (cause) => {
      const done = opened.length === 0 ? 'nothing' : `${opened.length} of ${drafts.length} draft PRs`;
      stop('pr_open_failed', `Opened ${done} for ${ticket}: push of ${head} succeeded, then open failed ${cause}`, 'CodeHost.openDraftPr');
    });
    opened.push(pullRequest);
    log.appendEvent({ run_id: runId, type: 'draft_pr', payload: { number: pullRequest.number, url: pullRequest.url, ...(part && { part: part.part }) } });
  }

  let stack: number | undefined;
  if (last !== undefined) {
    assertNotKilled(run.context, runId);
    const numbers = opened.map(({ number }) => number);
    stack = await orStop(
      () => codeHost.linkStack({ repo: slug, pullRequests: numbers }),
      (cause) => stop('pr_link_failed', `Opened ${numbers.map((number) => `#${number}`).join(', ')} for ${ticket}, then linking them as a stack failed ${cause}`, 'CodeHost.linkStack'),
    );
    log.appendEvent({ run_id: runId, type: 'pr_stack', payload: { number: stack ?? null } });
  }

  writeReport({ env, log: reader, runId, worktreePath: tree.path });
  run.transition('passed');
  const top = opened.at(-1);
  if (top === undefined) throw new Error('A run opens at least one pull request.');
  const data = { run_id: runId, ticket, status: 'passed' as const, number: top.number, url: top.url, branch: top.headBranch };
  if (last === undefined) {
    return { message: `Opened draft PR #${top.number} for ${ticket} (run ${runId}) on ${top.headBranch}: ${top.url}.`, data };
  }
  const pullRequests = parts.flatMap(({ part, title }, index) => {
    const own = opened[index];
    return own === undefined ? [] : [{ part, title, number: own.number, url: own.url, branch: own.headBranch }];
  });
  return {
    message: [
      `Opened ${pullRequests.length} draft PRs for ${ticket} (run ${runId}), one for each part of the plan. ${stackText(stack ?? null)}`,
      ...pullRequests.map(({ part, title, number, url }) => `${part}. #${number} ${title}: ${url}`),
    ].join('\n'),
    data: { ...data, pull_requests: pullRequests, stacked: stack !== undefined },
  };
}

/** Runs a code host call. A failure goes to `stop` as `(code): message`. */
async function orStop<T>(call: () => Promise<T>, stop: (cause: string) => never): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const code = error instanceof FactoryError ? error.code : 'error';
    return stop(`(${code}): ${error instanceof Error ? error.message : String(error)}`);
  }
}
