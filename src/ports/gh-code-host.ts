import { z } from 'zod';

import { FactoryError, refused } from '../platform/errors.js';
import type { CodeHost, CodeHostWrite, DraftPrInput, PullRequest, PushInput } from './code-host.js';
import { runCommand, type CommandResult, type RunCommand } from './run-command.js';

const FIELDS = 'number,title,url,headRefName,headRefOid,baseRefName,body,mergedAt';
const RETRY = 'factory clean';
/** gh's own status when the command needs authentication. */
const AUTH_EXIT = 4;
/** gh's own status when the command fails, including an unknown pull request. */
const FAILED_EXIT = 1;

/** The only branches the writes touch. */
const FACTORY_BRANCH = /^factory\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
const PULL_URL = /^(https:\/\/\S+\/pull\/([1-9][0-9]*))$/;
const WRITE_NEXT = 'Check the code host, then run factory run for this ticket again.';

// shortcut: only owner/name or host/owner/name; a longer path is refused until a work repo needs it.
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const time = z.string().min(1).refine((value) => Number.isFinite(Date.parse(value)), { error: 'must be a time' });

const GhViewSchema = z.strictObject({
  number: z.int().min(1),
  title: z.string(),
  url: z.string().min(1),
  headRefName: z.string().min(1),
  headRefOid: z.string().regex(/^[0-9a-f]{40,64}$/),
  baseRefName: z.string().min(1),
  body: z.string(),
  mergedAt: z.union([time, z.null()]),
});

const GhListSchema = z.array(GhViewSchema.pick({ number: true, title: true, url: true }));

const StackSchema = z.object({ number: z.int().min(1), pull_requests: z.array(z.object({ number: z.int().min(1) })) });

function slugOf(repo: string): string | undefined {
  const parts = repo.split('/');
  if ((parts.length !== 2 && parts.length !== 3) || !parts.every((part) => SEGMENT.test(part))) return undefined;
  return repo;
}

function readFailure(code: string, message: string, where: string, next: string): FactoryError {
  return new FactoryError({ code, message, where, next, nextCommand: RETRY, exitCode: 2 });
}

function missing(repo: string, number: number): FactoryError {
  return readFailure(
    'code_host_missing',
    `gh is not installed, so factory cannot read pull request #${number} in ${repo}.`,
    'gh',
    'Install GitHub CLI (`gh`), then run `factory clean` again.',
  );
}

function spawnFailed(repo: string, number: number, errorCode: string): FactoryError {
  return readFailure(
    'code_host_spawn_failed',
    `gh could not be started (${errorCode}), so factory cannot read pull request #${number} in ${repo}.`,
    'gh',
    'Check that gh is executable, then run `factory clean` again.',
  );
}

function unauthenticated(repo: string, number: number): FactoryError {
  return readFailure(
    'code_host_unauthenticated',
    `gh is not signed in, so factory cannot read pull request #${number} in ${repo}.`,
    'gh',
    'Run `gh auth login` yourself, then run `factory clean` again.',
  );
}

function notFound(repo: string, number: number): FactoryError {
  return readFailure(
    'pull_request_not_found',
    `Pull request #${number} in ${repo} was not found.`,
    'gh',
    'Check the repository and the pull request number, then run `factory clean` again.',
  );
}

function failed(repo: string, number: number, exitCode: number): FactoryError {
  return readFailure(
    'code_host_failed',
    `gh exited ${exitCode} while reading pull request #${number} in ${repo}.`,
    'gh',
    'Run `factory clean` again once gh can read that pull request.',
  );
}

function unreadable(repo: string, number: number): FactoryError {
  return readFailure(
    'pull_request_unreadable',
    `Pull request #${number} in ${repo} could not be read from the gh response.`,
    'gh',
    `Check that \`gh pr view ${number} --repo ${repo}\` prints JSON, then run \`factory clean\` again.`,
  );
}

/** Chosen from Node's `error.code` and gh's exit status. Text in the output is not consulted. */
function failureFor(repo: string, number: number, result: CommandResult): FactoryError | undefined {
  if (result.errorCode === 'ENOENT') return missing(repo, number);
  if (result.errorCode !== undefined) return spawnFailed(repo, number, result.errorCode);
  if (result.exitCode === 0) return undefined;
  if (result.exitCode === AUTH_EXIT) return unauthenticated(repo, number);
  // shortcut: gh exit 1 is an unknown pull request and any other generic failure; split them if gh gives the unknown case its own status.
  if (result.exitCode === FAILED_EXIT) return notFound(repo, number);
  return failed(repo, number, result.exitCode);
}

/** gh's JSON output read by `schema`. Undefined when it is not JSON or has another shape. */
function parsed<T>(schema: z.ZodType<T>, stdout: string): T | undefined {
  try {
    return schema.safeParse(JSON.parse(stdout)).data;
  } catch {
    return undefined;
  }
}

function viewOf(repo: string, number: number, stdout: string): PullRequest {
  const view = parsed(GhViewSchema, stdout);
  if (view === undefined || view.number !== number) throw unreadable(repo, number);
  return {
    number: view.number,
    title: view.title,
    url: view.url,
    headBranch: view.headRefName,
    headSha: view.headRefOid,
    baseRef: view.baseRefName,
    body: view.body,
    mergedAt: view.mergedAt,
  };
}

function gitPushArgs(input: PushInput): readonly string[] {
  return ['-C', input.worktree, 'push', input.remote, `${input.commit ?? 'HEAD'}:refs/heads/${input.branch}`];
}

function ghDraftArgs(input: DraftPrInput): readonly string[] {
  return ['pr', 'create', '--repo', input.repo, '--draft', '--head', input.branch, '--base', input.base, '--title', input.title, '--body-file', '-'];
}

function ghFindArgs(repo: string, branch: string): readonly string[] {
  return ['pr', 'list', '--repo', repo, '--head', branch, '--state', 'open', '--json', 'number,title,url'];
}

/** `--include` prints the HTTP status, because gh exits 1 for every HTTP error. */
function ghStacksArgs(slug: string, rest: readonly string[], query = ''): readonly string[] {
  const parts = slug.split('/');
  const host = parts.length === 3 ? ['--hostname', String(parts[0])] : [];
  return ['api', '--include', ...host, ...rest, `repos/${parts.slice(-2).join('/')}/stacks${query}`];
}

/** The HTTP status and the body of a `gh api --include` output. Undefined when no response came. */
function httpReply(stdout: string): { status: number; body: string } | undefined {
  const status = /^HTTP\/\S+ (\d{3})/.exec(stdout)?.[1];
  if (status === undefined) return undefined;
  const gap = /\r?\n\r?\n/.exec(stdout);
  return { status: Number(status), body: gap === null ? '' : stdout.slice(gap.index + gap[0].length) };
}

function gitDeleteArgs(input: PushInput): readonly string[] {
  return ['-C', input.worktree, 'push', input.remote, `:refs/heads/${input.branch}`];
}

function writeFailure(code: string, message: string, where: string): FactoryError {
  return refused({ code, message, where, next: WRITE_NEXT });
}

/** Refuses a branch outside `factory/` and a repo that is not a slug, before any process starts. Returns the repo slug. */
function guardWrite(method: Exclude<CodeHostWrite, 'linkStack'>, repo: string, branch: string): string {
  if (!FACTORY_BRANCH.test(branch)) {
    const action =
      method === 'push' ? 'pushes a branch' : method === 'deleteBranch' ? 'deletes a branch' : 'opens a draft pull request for a branch';
    throw refused({
      code: 'code_host_branch_refused',
      message: `The gh code host only ${action} that starts with factory/. Refused ${branch}.`,
      where: `CodeHost.${method}`,
      next: 'Use a factory/<ticket> branch. This adapter does not push or open any other branch.',
    });
  }
  return writeSlug(repo);
}

function writeSlug(repo: string): string {
  const slug = slugOf(repo);
  if (slug === undefined) {
    throw refused({
      code: 'code_host_repo_invalid',
      message: `The repository "${repo}" is not owner/name or host/owner/name, so nothing was started.`,
      where: repo,
      next: 'Give the work repo a code-host origin, then run factory run for this ticket again.',
    });
  }
  return slug;
}

function pushFailure(branch: string, result: CommandResult): FactoryError | undefined {
  if (result.errorCode === 'ENOENT') {
    return writeFailure('code_host_missing', `git is not installed, so factory cannot push ${branch}.`, 'git');
  }
  if (result.errorCode !== undefined) {
    return writeFailure('code_host_spawn_failed', `git could not be started (${result.errorCode}), so factory cannot push ${branch}.`, 'git');
  }
  if (result.exitCode === 0) return undefined;
  return writeFailure('code_host_failed', `git exited ${result.exitCode} while pushing ${branch}.`, 'git');
}

function deleteFailure(branch: string, result: CommandResult): FactoryError | undefined {
  if (result.errorCode === 'ENOENT') {
    return writeFailure('code_host_missing', `git is not installed, so factory cannot delete ${branch}.`, 'git');
  }
  if (result.errorCode !== undefined) {
    return writeFailure('code_host_spawn_failed', `git could not be started (${result.errorCode}), so factory cannot delete ${branch}.`, 'git');
  }
  if (result.exitCode === 0) return undefined;
  return writeFailure('code_host_failed', `git exited ${result.exitCode} while deleting ${branch}.`, 'git');
}

function openFailure(repo: string, branch: string, result: CommandResult): FactoryError | undefined {
  const what = `open a draft pull request for ${branch} in ${repo}`;
  if (result.errorCode === 'ENOENT') {
    return writeFailure('code_host_missing', `gh is not installed, so factory cannot ${what}.`, 'gh');
  }
  if (result.errorCode !== undefined) {
    return writeFailure('code_host_spawn_failed', `gh could not be started (${result.errorCode}), so factory cannot ${what}.`, 'gh');
  }
  if (result.exitCode === 0) return undefined;
  if (result.exitCode === AUTH_EXIT) {
    return writeFailure('code_host_unauthenticated', `gh is not signed in, so factory cannot ${what}.`, 'gh');
  }
  return writeFailure('code_host_failed', `gh exited ${result.exitCode} while opening a draft pull request for ${branch} in ${repo}.`, 'gh');
}

function stackFailure(repo: string, result: CommandResult, status: number | undefined): FactoryError {
  const what = `link the pull requests as a stack in ${repo}`;
  if (result.errorCode === 'ENOENT') return writeFailure('code_host_missing', `gh is not installed, so factory cannot ${what}.`, 'gh');
  if (result.errorCode !== undefined) {
    return writeFailure('code_host_spawn_failed', `gh could not be started (${result.errorCode}), so factory cannot ${what}.`, 'gh');
  }
  if (result.exitCode === AUTH_EXIT) return writeFailure('code_host_unauthenticated', `gh is not signed in, so factory cannot ${what}.`, 'gh');
  const how = status === undefined ? `gh exited ${result.exitCode}` : `the host answered HTTP ${status}`;
  return writeFailure('code_host_failed', `${how}, so factory cannot ${what}.`, 'gh');
}

/**
 * GitHub code host: one `gh pr view` for the pull request, one `git push` of HEAD to a `factory/` branch, one
 * `git push :refs/heads/<branch>` to delete that branch, and one `gh pr create --draft`. When
 * that create fails, one `gh pr list` looks for the open pull request of the branch. `linkStack` asks the Stacks API with
 * `gh api` for the stack of the first pull request, and creates one unless it already holds them all. No force flag, merge, review, comment or approve exists here.
 * `run` defaults to the real runner; tests inject one, so nothing in `npm test` starts git or gh.
 */
export function createGhCodeHost(options: { run?: RunCommand } = {}): CodeHost {
  const run = options.run ?? runCommand;
  /** The open pull request of a branch. Undefined when there is none or gh cannot say. */
  const findOpen = async (repo: string, branch: string): Promise<PullRequest | undefined> => {
    const listed = await run('gh', ghFindArgs(repo, branch));
    if (listed.errorCode !== undefined || listed.exitCode !== 0) return undefined;
    const found = parsed(GhListSchema, listed.stdout)?.[0];
    return found === undefined ? undefined : { ...found, headBranch: branch };
  };
  return {
    fetchPullRequest: async (repo, number) => {
      const slug = slugOf(repo);
      if (slug === undefined) {
        throw refused({
          code: 'code_host_repo_invalid',
          message: `The repository "${repo}" is not owner/name or host/owner/name, so gh was not started.`,
          where: repo,
          next: 'Give the worktree a GitHub origin, then run `factory clean` again.',
        });
      }
      if (!Number.isInteger(number) || number < 1) {
        throw refused({
          code: 'pull_request_invalid',
          message: `Pull request number ${number} is not a pull request gh can view.`,
          where: 'pull request',
          next: 'Pass a pull request number of 1 or more.',
        });
      }
      const view = await run('gh', ['pr', 'view', String(number), '--repo', slug, '--json', FIELDS]);
      const failure = failureFor(slug, number, view);
      if (failure) throw failure;
      return viewOf(slug, number, view.stdout);
    },
    push: async (input) => {
      guardWrite('push', input.repo, input.branch);
      const pushed = await run('git', gitPushArgs(input));
      const failure = pushFailure(input.branch, pushed);
      if (failure) throw failure;
    },
    openDraftPr: async (input) => {
      const slug = guardWrite('openDraftPr', input.repo, input.branch);
      const opened = await run('gh', ghDraftArgs(input), input.body);
      const failure = openFailure(slug, input.branch, opened);
      if (failure) {
        // gh fails when the branch already has an open pull request, as after a stop between the open and its event.
        const existing = opened.exitCode === FAILED_EXIT ? await findOpen(slug, input.branch) : undefined;
        if (existing !== undefined) return existing;
        throw failure;
      }
      const match = PULL_URL.exec(opened.stdout.trim());
      const url = match?.[1];
      const digits = match?.[2];
      if (url === undefined || digits === undefined) {
        throw writeFailure('draft_pr_unreadable', `gh printed no pull request URL for ${input.branch} in ${slug}.`, 'gh');
      }
      return { number: Number(digits), title: input.title, url, headBranch: input.branch };
    },
    linkStack: async ({ repo, pullRequests }) => {
      const slug = writeSlug(repo);
      const ask = async <T>(schema: z.ZodType<T>, args: readonly string[], input?: string): Promise<T | undefined> => {
        const result = await run('gh', args, input);
        const reply = httpReply(result.stdout);
        // GitHub answers 404 where stacks are off. The pull requests were just opened, so the repository is there.
        if (reply?.status === 404) return undefined;
        const found = result.exitCode === 0 && reply !== undefined ? parsed(schema, reply.body) : undefined;
        if (found === undefined) throw stackFailure(slug, result, reply?.status);
        return found;
      };
      const stacks = await ask(z.array(StackSchema), ghStacksArgs(slug, [], `?pull_request=${pullRequests[0]}`));
      if (stacks === undefined) return undefined;
      // A resume keeps the stack that is already there.
      const linked = stacks.find((stack) => pullRequests.every((number) => stack.pull_requests.some((item) => item.number === number)));
      if (linked !== undefined) return linked.number;
      const body = JSON.stringify({ pull_requests: pullRequests });
      return (await ask(StackSchema, ghStacksArgs(slug, ['--method', 'POST', '--input', '-']), body))?.number;
    },
    deleteBranch: async (input) => {
      guardWrite('deleteBranch', input.repo, input.branch);
      const deleted = await run('git', gitDeleteArgs(input));
      const failure = deleteFailure(input.branch, deleted);
      if (failure) throw failure;
    },
  };
}
