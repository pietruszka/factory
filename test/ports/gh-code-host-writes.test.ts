import { describe, expect, test } from 'vitest';

import { FactoryError } from '../../src/platform/errors.js';
import { createGhCodeHost } from '../../src/ports/gh-code-host.js';
import type { RunCommand } from '../../src/ports/run-command.js';

const SLUG = 'example.invalid/example-org/example-frontend';
const ORIGIN = 'https://example.invalid/example-org/example-frontend.git';
const BRANCH = 'factory/FE-123';
const TITLE = 'FE-123: Example summary';
const WORKTREE = 'example-worktree';
const PULL_URL = 'https://example.invalid/example-org/example-frontend/pull/17';

interface Reply {
  stdout?: string;
  exitCode?: number;
  errorCode?: string;
}

interface Recorded {
  command: string;
  args: readonly string[];
  input: string | undefined;
}

/** Local fake runner. Records each call and answers from a script. Rejects when the script is empty. */
function scriptedRun(replies: Reply[]): { run: RunCommand; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const run: RunCommand = (command, args, input) => {
    calls.push({ command, args: [...args], input });
    const reply = replies.shift();
    if (!reply) return Promise.reject(new Error('unexpected command'));
    const result = { stdout: reply.stdout ?? '', stderr: '', exitCode: reply.exitCode ?? 0 };
    return Promise.resolve(reply.errorCode === undefined ? result : { ...result, errorCode: reply.errorCode });
  };
  return { run, calls };
}

async function refusal(promise: Promise<unknown>): Promise<FactoryError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof FactoryError) return error;
    throw error;
  }
  throw new Error('expected a FactoryError refusal');
}

const pushInput = (branch = BRANCH) => ({ repo: SLUG, branch, worktree: WORKTREE, remote: ORIGIN });
const draftInput = (branch = BRANCH) => ({ repo: SLUG, branch, base: 'main', title: TITLE, body: 'Example body.' });

describe('gh code host: writes', () => {
  test('git push args have no force flag and target the factory branch', async () => {
    const { run, calls } = scriptedRun([{}]);

    await createGhCodeHost({ run }).push(pushInput());

    const args = ['-C', WORKTREE, 'push', ORIGIN, 'HEAD:refs/heads/factory/FE-123'];
    expect(calls).toEqual([{ command: 'git', args, input: undefined }]);
    expect(args).not.toContain('--force');
    expect(args).not.toContain('-f');
    expect(args.some((arg) => arg.startsWith('+'))).toBe(false);
    expect(args).not.toContain('refs/heads/main');
  });

  test('git push sends the named commit instead of HEAD', async () => {
    const { run, calls } = scriptedRun([{}]);

    await createGhCodeHost({ run }).push({ ...pushInput(), commit: 'abc1234' });

    expect(calls[0]?.args.at(-1)).toBe('abc1234:refs/heads/factory/FE-123');
  });

  test('gh pr create args are a draft and the body is stdin', async () => {
    const { run, calls } = scriptedRun([{ stdout: `${PULL_URL}\n` }]);

    const pullRequest = await createGhCodeHost({ run }).openDraftPr(draftInput());

    const args = ['pr', 'create', '--repo', SLUG, '--draft', '--head', BRANCH, '--base', 'main', '--title', TITLE, '--body-file', '-'];
    expect(calls).toEqual([{ command: 'gh', args, input: 'Example body.' }]);
    for (const word of ['merge', 'review', 'comment', 'approve']) expect(args).not.toContain(word);
    expect(pullRequest).toEqual({ number: 17, title: TITLE, url: PULL_URL, headBranch: BRANCH });
  });

  test('a branch that does not start with factory/ is refused and nothing starts', async () => {
    const { run, calls } = scriptedRun([]);
    const host = createGhCodeHost({ run });

    const push = await refusal(host.push(pushInput('feat/FE-123')));
    const draft = await refusal(host.openDraftPr(draftInput('feat/FE-123')));

    expect(push.code).toBe('code_host_branch_refused');
    expect(push.exitCode).toBe(2);
    expect(draft.code).toBe('code_host_branch_refused');
    expect(draft.exitCode).toBe(2);
    expect(calls).toEqual([]);
  });

  test('the host has no merge, review, comment, or approve method', () => {
    const { run } = scriptedRun([]);

    expect(Object.keys(createGhCodeHost({ run })).sort()).toEqual(['deleteBranch', 'fetchPullRequest', 'linkStack', 'openDraftPr', 'push']);
  });

  test('push reports a missing git and starts nothing further', async () => {
    const { run, calls } = scriptedRun([{ exitCode: 127, errorCode: 'ENOENT' }]);

    const error = await refusal(createGhCodeHost({ run }).push(pushInput()));

    expect(error.code).toBe('code_host_missing');
    expect(error.message).toBe('git is not installed, so factory cannot push factory/FE-123.');
    expect(calls).toHaveLength(1);
  });

  test('open reports gh exit 4 as unauthenticated', async () => {
    const { run } = scriptedRun([{ exitCode: 4 }]);

    const error = await refusal(createGhCodeHost({ run }).openDraftPr(draftInput()));

    expect(error.code).toBe('code_host_unauthenticated');
    expect(error.message).toBe(`gh is not signed in, so factory cannot open a draft pull request for factory/FE-123 in ${SLUG}.`);
  });

  test('open returns the open pull request the branch already has when gh pr create fails', async () => {
    const { run, calls } = scriptedRun([{ exitCode: 1 }, { stdout: JSON.stringify([{ number: 17, title: TITLE, url: PULL_URL }]) }]);

    const pullRequest = await createGhCodeHost({ run }).openDraftPr(draftInput());

    expect(calls[1]?.args).toEqual(['pr', 'list', '--repo', SLUG, '--head', BRANCH, '--state', 'open', '--json', 'number,title,url']);
    expect(pullRequest).toEqual({ number: 17, title: TITLE, url: PULL_URL, headBranch: BRANCH });
  });

  test('open still fails when gh pr create fails and the branch has no open pull request', async () => {
    const { run } = scriptedRun([{ exitCode: 1 }, { stdout: '[]' }]);

    expect((await refusal(createGhCodeHost({ run }).openDraftPr(draftInput()))).code).toBe('code_host_failed');
  });

  test('open with no pull URL is draft_pr_unreadable', async () => {
    const { run } = scriptedRun([{ stdout: 'not a url\n', exitCode: 0 }]);

    const error = await refusal(createGhCodeHost({ run }).openDraftPr(draftInput()));

    expect(error.code).toBe('draft_pr_unreadable');
    expect(error.message).toBe(`gh printed no pull request URL for factory/FE-123 in ${SLUG}.`);
  });

  test('open reports a non-zero gh exit', async () => {
    const { run } = scriptedRun([{ exitCode: 2 }]);

    const error = await refusal(createGhCodeHost({ run }).openDraftPr(draftInput()));

    expect(error.code).toBe('code_host_failed');
    expect(error.message).toContain('exited 2');
  });
});

describe('gh code host: stacks', () => {
  const http = (status: string, body: unknown): string => `HTTP/2.0 ${status}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(body)}`;
  const stack = (number: number, ...numbers: number[]) => ({ number, pull_requests: numbers.map((item) => ({ number: item })) });
  const PATH = 'repos/example-org/example-frontend/stacks';
  const link = (replies: Reply[]) => {
    const { run, calls } = scriptedRun(replies);
    return { linked: createGhCodeHost({ run }).linkStack({ repo: SLUG, pullRequests: [17, 18, 19] }), calls };
  };

  test('asks for the stack of the first pull request, then creates one, bottom first', async () => {
    const { linked, calls } = link([{ stdout: http('200 OK', []) }, { stdout: http('201 Created', stack(7, 17, 18, 19)) }]);

    expect(await linked).toBe(7);
    expect(calls).toEqual([
      { command: 'gh', args: ['api', '--include', '--hostname', 'example.invalid', `${PATH}?pull_request=17`], input: undefined },
      { command: 'gh', args: ['api', '--include', '--hostname', 'example.invalid', '--method', 'POST', '--input', '-', PATH], input: '{"pull_requests":[17,18,19]}' },
    ]);
  });

  test('keeps a stack that already holds them all', async () => {
    const { linked, calls } = link([{ stdout: http('200 OK', [stack(7, 17, 18, 19)]) }]);

    expect(await linked).toBe(7);
    expect(calls).toHaveLength(1);
  });

  test('a 404 means that the host has no stacks for the repository', async () => {
    const { linked } = link([{ stdout: http('404 Not Found', { message: 'Not Found' }), exitCode: 1 }]);

    expect(await linked).toBeUndefined();
  });

  test.each([
    [{ stdout: http('422 Unprocessable Entity', {}), exitCode: 1 }, 'code_host_failed', 'the host answered HTTP 422'],
    [{ exitCode: 1 }, 'code_host_failed', 'gh exited 1'],
    [{ exitCode: 4 }, 'code_host_unauthenticated', 'gh is not signed in'],
    [{ exitCode: 127, errorCode: 'ENOENT' }, 'code_host_missing', 'gh is not installed'],
  ])('any other failure of the create is refused: %o', async (reply, code, text) => {
    const error = await refusal(link([{ stdout: http('200 OK', []) }, reply]).linked);

    expect(error.code).toBe(code);
    expect(error.message).toBe(`${text}, so factory cannot link the pull requests as a stack in ${SLUG}.`);
  });
});
