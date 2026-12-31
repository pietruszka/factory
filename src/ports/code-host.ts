import { FactoryError } from '../platform/errors.js';

export interface PullRequest {
  number: number;
  title: string;
  url: string;
  headBranch: string;
  /** Filled by `fetchPullRequest`; a draft that was just opened has none of the three. */
  headSha?: string;
  baseRef?: string;
  body?: string;
  /** ISO-8601 time the pull request was merged; absent or null when it is not merged. */
  mergedAt?: string | null;
}

export type CodeHostWrite = 'push' | 'openDraftPr' | 'linkStack' | 'deleteBranch';

export interface PushInput {
  repo: string;
  branch: string;
  worktree: string;
  remote: string;
  /** The commit to push. HEAD of the worktree when absent. `deleteBranch` does not read it. */
  commit?: string;
}

export interface DraftPrInput {
  repo: string;
  branch: string;
  base: string;
  title: string;
  body: string;
}

interface StackInput {
  repo: string;
  /** The numbers of open pull requests, bottom first. Each one targets the branch of the one before it. */
  pullRequests: readonly number[];
}

export interface CodeHost {
  fetchPullRequest(repo: string, number: number): Promise<PullRequest>;
  push(input: PushInput): Promise<void>;
  openDraftPr(input: DraftPrInput): Promise<PullRequest>;
  /** Links the pull requests as one stack and returns its number. Undefined when the host has no stacks for the repository. */
  linkStack(input: StackInput): Promise<number | undefined>;
  deleteBranch(input: PushInput): Promise<void>;
}

export interface CodeHostCall {
  method: 'fetchPullRequest' | CodeHostWrite;
  args: unknown;
}

export interface RecordingCodeHost extends CodeHost {
  readonly calls: readonly CodeHostCall[];
  /** Puts a write on the allow-list. The default allow-list is empty. */
  allow(method: CodeHostWrite): void;
}

interface RecordingCodeHostOptions {
  pullRequests?: Record<string, PullRequest>;
  /** False: the host has no stacks for any repository. */
  stacks?: boolean;
}

/**
 * A CodeHost that records every call. A write throws `write_not_allowed` until the test allows it.
 * Reads return the scripted pull requests, keyed `owner/repo#number`. Opened drafts are numbered from 1.
 */
export function createRecordingCodeHost(options: RecordingCodeHostOptions): RecordingCodeHost {
  const calls: CodeHostCall[] = [];
  const allowed = new Set<CodeHostWrite>();

  const guardWrite = (method: CodeHostWrite, args: PushInput | DraftPrInput | StackInput): void => {
    calls.push({ method, args });
    if (allowed.has(method)) return;
    throw new FactoryError({
      code: 'write_not_allowed',
      message: `The test fake refused ${method}: it is not on the allow-list.`,
      where: `CodeHost.${method}`,
      next: `call allow('${method}') in the test if this write is expected`,
      exitCode: 2,
    });
  };

  return {
    calls,
    allow: (method) => {
      allowed.add(method);
    },
    fetchPullRequest: (repo, number) => {
      calls.push({ method: 'fetchPullRequest', args: { repo, number } });
      const pullRequest = options.pullRequests?.[`${repo}#${number}`];
      if (!pullRequest) {
        return Promise.reject(new Error(`No scripted pull request for ${repo}#${number}.`));
      }
      return Promise.resolve(pullRequest);
    },
    push: (input) =>
      Promise.resolve().then(() => {
        guardWrite('push', input);
      }),
    openDraftPr: (input) =>
      Promise.resolve().then(() => {
        guardWrite('openDraftPr', input);
        const number = calls.filter(({ method }) => method === 'openDraftPr').length;
        return {
          number,
          title: input.title,
          url: `https://example.invalid/${input.repo}/pull/${number}`,
          headBranch: input.branch,
        };
      }),
    linkStack: (input) =>
      Promise.resolve().then(() => {
        guardWrite('linkStack', input);
        return options.stacks === false ? undefined : 1;
      }),
    deleteBranch: (input) =>
      Promise.resolve().then(() => {
        guardWrite('deleteBranch', input);
      }),
  };
}
