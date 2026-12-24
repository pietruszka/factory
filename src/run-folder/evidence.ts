import { openRunFolder } from './folder.js';

export interface WriteEvidenceDiffOptions {
  env: NodeJS.ProcessEnv;
  repo: string;
  ticket: string;
  runId: string;
  diff: string;
}

/** Writes the patch to `runs/<runId>/evidence/diff.patch` (mode 0600) and returns its path. Copies no tree. */
export function writeEvidenceDiff(options: WriteEvidenceDiffOptions): string {
  const { env, repo, ticket, runId, diff } = options;
  return openRunFolder(env, { repo, ticket }).run(runId).diff.write(diff);
}
