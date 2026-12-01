import { describe, expect, test } from 'vitest';

import { FactoryError } from '../../src/platform/errors.js';
import { createGhCodeHost } from '../../src/ports/gh-code-host.js';
import type { RunCommand } from '../../src/ports/run-command.js';

const REPO = 'github.com/example-org/example-frontend';
const VIEW_ARGS = ['pr', 'view', '42', '--repo', REPO, '--json', 'number,title,url,headRefName,mergedAt'];

interface Reply {
  stdout?: string;
  exitCode?: number;
  errorCode?: string;
}

function view(mergedAt: string | null, number = 42): string {
  return JSON.stringify({
    number,
    title: 'Example change',
    url: `https://github.com/example-org/example-frontend/pull/${number}`,
    headRefName: 'feat/FE-201-example',
    mergedAt,
  });
}

/** Local fake runner. Records each call and answers from a script. Throws when the script is empty. */
function scriptedRun(replies: Reply[]): { run: RunCommand; calls: Array<[string, readonly string[]]> } {
  const calls: Array<[string, readonly string[]]> = [];
  const run: RunCommand = (command, args) => {
    calls.push([command, [...args]]);
    const reply = replies.shift();
    if (!reply) return Promise.reject(new Error('unexpected command'));
    const result: { stdout: string; stderr: string; exitCode: number; errorCode?: string } = {
      stdout: reply.stdout ?? '',
      stderr: '',
      exitCode: reply.exitCode ?? 0,
    };
    if (reply.errorCode !== undefined) result.errorCode = reply.errorCode;
    return Promise.resolve(result);
  };
  return { run, calls };
}

async function refusal(promise: Promise<unknown>): Promise<FactoryError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(FactoryError);
    return error as FactoryError;
  }
  throw new Error('expected a FactoryError refusal');
}

function fields(error: FactoryError) {
  return {
    code: error.code,
    message: error.message,
    where: error.where,
    next: error.next,
    exitCode: error.exitCode,
    nextCommand: error.nextCommand,
  };
}

describe('gh code host: a pull request read', () => {
  test('reads the merge time and the identity with one fixed gh call', async () => {
    const { run, calls } = scriptedRun([{ stdout: view('2025-12-24T10:00:00Z') }]);

    const pullRequest = await createGhCodeHost({ run }).fetchPullRequest(REPO, 42);

    expect(pullRequest).toEqual({
      number: 42,
      title: 'Example change',
      url: 'https://github.com/example-org/example-frontend/pull/42',
      headBranch: 'feat/FE-201-example',
      mergedAt: '2025-12-24T10:00:00Z',
    });
    expect(calls).toEqual([['gh', VIEW_ARGS]]);
  });

  test('a pull request that is not merged returns mergedAt null', async () => {
    const { run, calls } = scriptedRun([{ stdout: view(null) }]);

    const pullRequest = await createGhCodeHost({ run }).fetchPullRequest('example-org/example-frontend', 42);

    expect(pullRequest.mergedAt).toBeNull();
    expect(pullRequest.number).toBe(42);
    expect(calls).toEqual([
      ['gh', ['pr', 'view', '42', '--repo', 'example-org/example-frontend', '--json', 'number,title,url,headRefName,mergedAt']],
    ]);
  });

  test('a response for a different pull request is pull_request_unreadable', async () => {
    const { run } = scriptedRun([{ stdout: view('2025-12-24T10:00:00Z', 7) }]);

    const error = await refusal(createGhCodeHost({ run }).fetchPullRequest(REPO, 42));

    expect(fields(error).code).toBe('pull_request_unreadable');
  });

  test('output that is not a pull request is pull_request_unreadable', async () => {
    const { run } = scriptedRun([{ stdout: '{"number":42}' }]);

    const error = await refusal(createGhCodeHost({ run }).fetchPullRequest(REPO, 42));

    expect(fields(error)).toEqual({
      code: 'pull_request_unreadable',
      message: `Pull request #42 in ${REPO} could not be read from the gh response.`,
      where: 'gh',
      next: `Check that \`gh pr view 42 --repo ${REPO}\` prints JSON, then run \`factory clean\` again.`,
      exitCode: 2,
      nextCommand: 'factory clean',
    });
  });
});

describe('gh code host: failure modes stay distinct and start no write', () => {
  test('a missing gh is code_host_missing from ENOENT', async () => {
    const { run, calls } = scriptedRun([{ exitCode: 127, errorCode: 'ENOENT' }]);

    const error = await refusal(createGhCodeHost({ run }).fetchPullRequest(REPO, 42));

    expect(fields(error)).toEqual({
      code: 'code_host_missing',
      message: `gh is not installed, so factory cannot read pull request #42 in ${REPO}.`,
      where: 'gh',
      next: 'Install GitHub CLI (`gh`), then run `factory clean` again.',
      exitCode: 2,
      nextCommand: 'factory clean',
    });
    expect(calls).toEqual([['gh', VIEW_ARGS]]);
  });

  test('a gh that cannot start for another reason is not reported as missing', async () => {
    const { run } = scriptedRun([{ exitCode: 127, errorCode: 'EACCES' }]);

    const error = await refusal(createGhCodeHost({ run }).fetchPullRequest(REPO, 42));

    expect(fields(error).code).toBe('code_host_spawn_failed');
    expect(error.message).toContain('EACCES');
  });

  test('gh exit 4 is code_host_unauthenticated', async () => {
    const { run } = scriptedRun([{ exitCode: 4 }]);

    const error = await refusal(createGhCodeHost({ run }).fetchPullRequest(REPO, 42));

    expect(fields(error)).toEqual({
      code: 'code_host_unauthenticated',
      message: `gh is not signed in, so factory cannot read pull request #42 in ${REPO}.`,
      where: 'gh',
      next: 'Run `gh auth login` yourself, then run `factory clean` again.',
      exitCode: 2,
      nextCommand: 'factory clean',
    });
  });

  test('gh exit 1 is pull_request_not_found', async () => {
    const { run } = scriptedRun([{ exitCode: 1 }]);

    const error = await refusal(createGhCodeHost({ run }).fetchPullRequest(REPO, 42));

    expect(fields(error).code).toBe('pull_request_not_found');
    expect(error.message).toContain(`#42`);
  });

  test('any other gh exit is code_host_failed and names the status', async () => {
    const { run } = scriptedRun([{ exitCode: 2 }]);

    const error = await refusal(createGhCodeHost({ run }).fetchPullRequest(REPO, 42));

    expect(fields(error).code).toBe('code_host_failed');
    expect(error.message).toContain('exited 2');
  });

  test.each([
    ['example-frontend', 'code_host_repo_invalid'],
    ['-owner/repo', 'code_host_repo_invalid'],
  ])('the repository %j is refused before gh starts', async (repo, code) => {
    const { run, calls } = scriptedRun([]);

    const error = await refusal(createGhCodeHost({ run }).fetchPullRequest(repo, 42));

    expect(error.code).toBe(code);
    expect(calls).toEqual([]);
  });

  test('a pull request number of 0 is refused before gh starts', async () => {
    const { run, calls } = scriptedRun([]);

    const error = await refusal(createGhCodeHost({ run }).fetchPullRequest(REPO, 0));

    expect(error.code).toBe('pull_request_invalid');
    expect(calls).toEqual([]);
  });

  test('push and openDraftPr are refused and gh is not started', async () => {
    const { run, calls } = scriptedRun([]);
    const host = createGhCodeHost({ run });

    const push = await refusal(host.push({ repo: REPO, branch: 'feat/FE-201-example' }));
    const draft = await refusal(host.openDraftPr({ repo: REPO, branch: 'feat/FE-201-example', title: 'Example', body: 'Example' }));

    expect(push.code).toBe('code_host_write_unsupported');
    expect(draft.code).toBe('code_host_write_unsupported');
    expect(push.message).not.toBe(draft.message);
    expect(calls).toEqual([]);
  });
});
