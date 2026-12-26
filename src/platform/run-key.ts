/**
 * The run key is what `runs.ticket` holds: a Jira key for a ticket run, the pull request URL for a
 * review run (flow F). A URL cannot name a folder, so run folders and worktrees use `pr-<n>`.
 */

const PULL_URL = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9._-]+)\/pull\/([1-9]\d*)\/?$/;

export interface PullRequestRef {
  /** `owner/repo` */
  slug: string;
  number: number;
}

/** A `https://github.com/<owner>/<repo>/pull/<n>` URL, or undefined. */
export function parsePullRequestUrl(value: string): PullRequestRef | undefined {
  const match = PULL_URL.exec(value);
  if (match === null) return undefined;
  const [, owner = '', repo = '', number = ''] = match;
  return { slug: `${owner}/${repo}`, number: Number(number) };
}

/** The folder name of a run key. Unique per repo, which is how folders are laid out. */
export function runDirName(runKey: string): string {
  const pull = parsePullRequestUrl(runKey);
  return pull === undefined ? runKey : `pr-${pull.number}`;
}
