import { z } from 'zod';

import { FactoryError, refused } from '../platform/errors.js';
import type { CodeHost, PullRequest } from './code-host.js';
import { runCommand, type CommandResult, type RunCommand } from './run-command.js';

const FIELDS = 'number,title,url,headRefName,mergedAt';
const RETRY = 'factory clean';
/** gh's own status when the command needs authentication. */
const AUTH_EXIT = 4;
/** gh's own status when the command fails, including an unknown pull request. */
const FAILED_EXIT = 1;

// shortcut: only owner/name or host/owner/name; a longer path is refused until a work repo needs it.
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const time = z.string().min(1).refine((value) => Number.isFinite(Date.parse(value)), { error: 'must be a time' });

const GhViewSchema = z.strictObject({
  number: z.int().min(1),
  title: z.string(),
  url: z.string().min(1),
  headRefName: z.string().min(1),
  mergedAt: z.union([time, z.null()]),
});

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

function viewOf(repo: string, number: number, stdout: string): PullRequest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw unreadable(repo, number);
  }
  const view = GhViewSchema.safeParse(parsed);
  if (!view.success || view.data.number !== number) throw unreadable(repo, number);
  return {
    number: view.data.number,
    title: view.data.title,
    url: view.data.url,
    headBranch: view.data.headRefName,
    mergedAt: view.data.mergedAt,
  };
}

// shortcut: push, open, comment, merge and approve stay refused; add the gh write on this same `run` when draft pull requests land.
function refuseWrite(method: 'push' | 'openDraftPr'): FactoryError {
  const action = method === 'push' ? 'push' : 'open a draft pull request';
  return refused({
    code: 'code_host_write_unsupported',
    message: `The gh code host does not ${action} yet.`,
    where: `CodeHost.${method}`,
    next: 'Opening and updating pull requests is a later change. This adapter only reads a merge time.',
  });
}

/**
 * Read-only GitHub code host: one `gh pr view` for the merge time. Writes are refused and start nothing.
 * `run` defaults to the real runner; tests inject one, so nothing in `npm test` starts gh.
 */
export function createGhCodeHost(options: { run?: RunCommand } = {}): CodeHost {
  const run = options.run ?? runCommand;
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
    push: () => Promise.reject(refuseWrite('push')),
    openDraftPr: () => Promise.reject(refuseWrite('openDraftPr')),
  };
}
