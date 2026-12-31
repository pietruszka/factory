import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { refused } from '../platform/errors.js';
import { resolveComparablePath } from '../platform/path-helpers.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import type { CodeHost, CodeHostWrite } from '../ports/code-host.js';
import type { TicketSource } from '../ports/ticket-source.js';
import { runGit } from '../worktree/git.js';
import { checkoutFile, SAMPLE_INPUTS, SANDBOX_DIR } from './todo-sandbox.js';

/** The sample has no remote. This pull request exists only in the sandbox code host. */
export const SANDBOX_SLUG = 'factory-sandbox/todo-app';
const PULL_NUMBER = 1;
const REVIEW_BRANCH = 'review/todo-v1';

const ticketsSchema = z.array(
  z.strictObject({
    key: z.string(),
    summary: z.string(),
    description: z.string(),
    acceptanceCriteria: z.string(),
    status: z.string(),
    labels: z.array(z.string()).optional(),
  }),
);

/** True for the unpacked sample of this factory home, and for no other checkout. */
export function isSandboxCheckout(env: NodeJS.ProcessEnv, checkout: string): boolean {
  return resolveComparablePath(checkout) === resolveComparablePath(join(resolveFactoryPaths(env).sandboxRoot, SANDBOX_DIR));
}

/** Serves the scripted tickets of the sample from a file. Any other key goes to `fallback`. */
export function createSandboxTicketSource(fallback: TicketSource): TicketSource {
  const tickets = ticketsSchema.parse(JSON.parse(readFileSync(checkoutFile(join(SAMPLE_INPUTS, 'tickets.json')), 'utf8')));
  return {
    fetchTicket: (key) => {
      const ticket = tickets.find((candidate) => candidate.key === key);
      return ticket === undefined ? fallback.fetchTicket(key) : Promise.resolve(ticket);
    },
  };
}

/** Reads the sample's one pull request from the local review branch. Every write is refused. */
export function createSandboxCodeHost({ env, checkout }: { env: NodeJS.ProcessEnv; checkout: string }): CodeHost {
  const refuse = (method: CodeHostWrite) =>
    Promise.reject(
      refused({
        code: 'write_not_allowed',
        message: `The sandbox code host refused ${method}: it only reads.`,
        where: `CodeHost.${method}`,
        next: 'The sample has no remote. Use a work repo with a GitHub origin to push or open a pull request.',
      }),
    );
  return {
    fetchPullRequest: (repo, number) => {
      const url = `https://github.com/${SANDBOX_SLUG}/pull/${PULL_NUMBER}`;
      const head = runGit(env, checkout, ['rev-parse', '--verify', `refs/heads/${REVIEW_BRANCH}`], { profile: 'isolated' });
      if (repo !== SANDBOX_SLUG || number !== PULL_NUMBER || !head.ok) {
        return Promise.reject(
          refused({
            code: 'pull_request_not_found',
            message: `The sandbox has no pull request #${number} in ${repo}, or no ${REVIEW_BRANCH} branch.`,
            where: checkout,
            next: `Run \`factory dev-init --sample todo-v1\`, then \`factory review ${url}\`.`,
          }),
        );
      }
      return Promise.resolve({
        number,
        title: 'TODO-2 Clear completed todos',
        url,
        headBranch: REVIEW_BRANCH,
        headSha: head.stdout,
        baseRef: 'main',
        body: 'Adds a "Clear completed" button and a status line that says what was cleared.',
        mergedAt: null,
      });
    },
    push: () => refuse('push'),
    openDraftPr: () => refuse('openDraftPr'),
    linkStack: () => refuse('linkStack'),
    deleteBranch: () => refuse('deleteBranch'),
  };
}
