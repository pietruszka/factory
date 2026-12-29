import { readFileSync } from 'node:fs';
import { z } from 'zod';

import { abandonRun } from '../abandon/abandon-run.js';
import type { RepoName } from '../cli/checkout.js';
import { EXIT_CODES } from '../cli/exit-codes.js';
import type { EnvironmentProbe } from '../cli/version-check.js';
import type { PlanCommandOptions } from '../cli/plan.js';
import type { Config } from '../config/schema.js';
import type { CostOptions } from '../cost/types.js';
import { prependUpgradeWarnings } from '../event-log/open.js';
import type { GateRunner } from '../gates/gate.js';
import { splitCriteria } from '../plan/contract.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError, refused } from '../platform/errors.js';
import { parseTicketKey, type TicketKey } from '../platform/ticket-key.js';
import type { ModelCatalogLoader } from '../preflight/models.js';
import type { CodeHost, PullRequest } from '../ports/code-host.js';
import { createPosixProcessTable } from '../ports/process-table.js';
import { createPosixSpawner } from '../ports/spawner.js';
import type { TicketSource } from '../ports/ticket-source.js';
import type { Platform } from '../ports/platform.js';
import { QUESTIONS, route } from '../router/route.js';
import { writeSecureFile } from '../run-folder/files.js';
import { openRunFolder } from '../run-folder/folder.js';
import { stop } from '../session/run.js';
import { openSession, type Session } from '../session/session.js';
import { runGit } from '../worktree/git.js';
import type { CommandRunner } from '../worktree/install.js';
import { runReviewChecks, writeReviewDiff } from './review-checks.js';
import { draftReview } from './review-draft.js';
import { openRunIntake } from './run-intake.js';

interface EnterReviewOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  checkout: string;
  repo: RepoName;
  config: Config;
  configHash: string;
  /** The canonical PR URL. It is the run key: `runs.ticket`. */
  url: string;
  /** `owner/repo` */
  slug: string;
  number: number;
  /** Where git fetches the head and the base from: `origin`, or `.` for the sample, which has no remote. */
  remote: 'origin' | '.';
  /** `--ticket`. Without it the key is read from the pull request. */
  ticket: TicketKey | undefined;
  packageVersion: string;
  source: TicketSource;
  codeHost: CodeHost;
  platform: (warn: (message: string) => void) => Platform;
  probe: EnvironmentProbe;
  loadCatalog: ModelCatalogLoader;
  installRun: CommandRunner;
  gateRun: GateRunner;
  runtime: PlanCommandOptions['runtime'];
  cost: CostOptions | undefined;
}

type ReviewPullRequest = PullRequest & Required<Pick<PullRequest, 'headSha' | 'baseRef' | 'body'>>;

const LINKED_KEY = /[A-Z][A-Z0-9]+-\d+/;
const snapshotHead = z.object({ headSha: z.string() });

/** The first ticket key in the title, then the head branch, then the body. */
function linkedTicket(pull: ReviewPullRequest): string | undefined {
  return [pull.title, pull.headBranch, pull.body].map((text) => LINKED_KEY.exec(text)?.[0]).find((key) => key !== undefined);
}

async function readPull({ codeHost, slug, number, url }: EnterReviewOptions): Promise<ReviewPullRequest> {
  let pull: PullRequest;
  try {
    pull = await codeHost.fetchPullRequest(slug, number);
  } catch (error) {
    if (!(error instanceof FactoryError)) throw error;
    // The gh adapter words its next action for `factory clean`.
    const retry = `factory review ${url}`;
    throw new FactoryError({
      code: error.code,
      message: error.message,
      where: error.where,
      next: error.next.replaceAll('factory clean', retry),
      nextCommand: retry,
      exitCode: error.exitCode,
    });
  }
  const { headSha, baseRef, body } = pull;
  if (headSha === undefined || baseRef === undefined || body === undefined) {
    throw refused({
      code: 'pull_request_unreadable',
      message: `The code host gave no head commit, base branch or body for ${url}.`,
      where: url,
      next: `Run factory review ${url} again.`,
    });
  }
  return { ...pull, headSha, baseRef, body };
}

/** The `review.md` of a passed review of this head, or undefined. */
function passedReview({ env, repo, url }: EnterReviewOptions, session: Session, headSha: string): string | undefined {
  const rows = session.reader.query("SELECT run_id FROM runs WHERE repo = ? AND ticket = ? AND flow = 'F' AND status = 'passed'", repo, url);
  for (const row of rows) {
    const folder = openRunFolder(env, { repo, ticket: url }).run(String(row.run_id));
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(folder.pullRequest.path, 'utf8'));
    } catch {
      continue;
    }
    if (snapshotHead.safeParse(raw).data?.headSha === headSha) return folder.review.path;
  }
  return undefined;
}

/** `git fetch <remote> pull/<n>/head` in the owner's checkout: it adds objects and moves no branch. */
function fetchHead({ env, checkout, number, remote }: EnterReviewOptions): void {
  const fetched = runGit(env, checkout, ['fetch', '--quiet', '--no-tags', remote, `pull/${number}/head`], { profile: 'user' });
  if (fetched.ok) return;
  throw refused({
    code: 'pull_request_fetch_failed',
    message: `git could not fetch pull/${number}/head from origin: ${fetched.stderr}`,
    where: checkout,
    next: 'Check that git can fetch from origin, then run factory review again.',
  });
}

async function intake(options: EnterReviewOptions, session: Session) {
  const { env, deps, checkout, repo, config, url } = options;
  const pull = await readPull(options);

  const review = passedReview(options, session, pull.headSha);
  if (review !== undefined) {
    throw refused({
      code: 'review_exists',
      message: `${url} at ${pull.headSha} was already reviewed: ${review}`,
      where: review,
      next: 'Read that review.md. A new commit on the pull request starts a new review.',
    });
  }

  // The ticket is read before the run starts, so the run row has its tier. With no key the tier is unknown, which is T2.
  const found = options.ticket ?? linkedTicket(pull);
  const ticket = found === undefined ? undefined : parseTicketKey(found, `factory review ${url} --ticket FE-123`);
  const read = ticket === undefined ? undefined : { ticket, fetched: await options.source.fetchTicket(ticket) };
  const routed = read === undefined ? undefined : route(read.fetched, config.risk_tiers);

  // One open run per PR. A review changes nothing, so an unfinished one is simply replaced.
  const open = session.findRun({ repo, ticket: url, which: 'open' });
  if (open !== undefined) {
    const processTable = createPosixProcessTable();
    await abandonRun({ run: open, processTable, spawner: createPosixSpawner({ processTable, deps }), reason: 'superseded' });
  }

  const { run, folder, prepare, guard } = await openRunIntake(session, options, {
    key: url,
    flow: 'F',
    tier: routed?.tier ?? 'T2',
    baseCommit: pull.headSha,
    command: `factory review ${url}`,
    // The command is the route. The ticket still gives the tier, size and clarity.
    route: routed && {
      ...routed,
      flow: 'F',
      rule: 'command:review',
      decision: 'accept',
      reason: 'factory review starts flow F.',
      next: 'Check out the pull request head.',
    },
  });
  const { runId } = run;

  if (read === undefined || routed === undefined) {
    const next = `Run factory review ${url} --ticket <KEY>.`;
    stop(run, 'needs_human', { next });
    throw new FactoryError({
      code: 'ticket_not_linked',
      message: `No ticket key is in the title, the branch or the body of ${url}.`,
      where: url,
      next,
      exitCode: EXIT_CODES.needsAttention,
    });
  }

  const { number, title, headBranch, headSha, baseRef, body } = pull;
  const { worktree, before: criteria } = await prepare({
    ticket: read.ticket,
    fetched: read.fetched,
    beforeWorktree: () => {
      writeSecureFile(
        folder.pullRequest.path,
        `${JSON.stringify({ url, number, title, headBranch, headSha, baseRef, body, ticketKey: read.ticket }, null, 2)}\n`,
      );
      const listed = splitCriteria(read.fetched.acceptanceCriteria);
      if (listed.length === 0) {
        const next = `Add acceptance criteria to ${read.ticket}, then run factory review ${url}.`;
        stop(run, 'needs_human', { next: `${QUESTIONS} ${next}` });
        throw new FactoryError({ code: 'criteria_empty', message: QUESTIONS, where: read.ticket, next, exitCode: EXIT_CODES.needsAttention });
      }
      fetchHead(options);
      return listed;
    },
  });
  // The checks start in `routing`, so a bad reviewer config is still a failed start.
  const reviewed = await guard(async () => {
    await worktree.install({ repoPath: checkout, run: options.installRun });
    const diffPath = writeReviewDiff({ env, checkout, remote: options.remote, worktree: worktree.path, baseRef, headSha, diff: folder.diff });
    return await runReviewChecks(run, {
      config,
      url,
      ticket: read.ticket,
      criteria,
      worktree: worktree.path,
      headSha: pull.headSha,
      diffPath,
      gateRun: options.gateRun,
      runtime: options.runtime,
      cost: options.cost,
    });
  });

  const draft = await draftReview(run, {
    ...reviewed,
    url,
    ticket: read.ticket,
    headSha: pull.headSha,
    folder,
    worktree: worktree.path,
    platform: options.platform,
  });

  const copied = draft.warning ?? 'It is on the clipboard.';
  return {
    message: `Reviewed ${url} against ${read.ticket} (run ${runId}): ${reviewed.outcome}. The draft is ${draft.path}. ${copied} Nothing was posted. The PR head is checked out at ${worktree.path}.`,
    data: {
      run_id: runId,
      pull_request: url,
      ticket: read.ticket,
      repo,
      status: run.status(),
      outcome: reviewed.outcome,
      gates: reviewed.gates,
      head_sha: pull.headSha,
      worktree: worktree.path,
      run_folder: folder.path,
      review: draft.path,
      warning: draft.warning ?? null,
    },
  };
}

/** `factory review <url>`: intake, a worktree at the PR head, the gates, the reviewer and the draft. Writes nothing to any host. */
export async function enterReview(options: EnterReviewOptions) {
  const session = openSession({ env: options.env, deps: options.deps, factoryVersion: options.packageVersion, create: true });
  try {
    const result = await intake(options, session);
    return { ...result, message: prependUpgradeWarnings(session.log.upgradeWarnings, result.message) };
  } finally {
    session.close();
  }
}
