import { openRunFolder, type ContextPackInput } from '../run-folder/folder.js';
import { type PlanCriterion } from './contract.js';

export interface ContextPackOptions extends ContextPackInput {
  env: NodeJS.ProcessEnv;
  repo: string;
  /** The ticket slug that names the run folder. */
  ticket: string;
  runId: string;
}

/** Writes `runs/<runId>/context/pack.json` for the planner and returns its path and the numbered criteria. */
export function writeContextPack(options: ContextPackOptions) {
  const { env, repo, ticket, runId, ...input } = options;
  return openRunFolder(env, { repo, ticket }).run(runId).pack.write(input);
}

interface ReadContextPackOptions {
  env: NodeJS.ProcessEnv;
  repo: string;
  ticket: string;
  runId: string;
}

/** The pack's path, criteria, protected globs and flow, or undefined when the file is missing, unreadable or not a pack. */
export function readContextPack({
  env,
  repo,
  ticket,
  runId,
}: ReadContextPackOptions): { path: string; criteria: PlanCriterion[]; protectedGlobs: readonly string[]; flow: string } | undefined {
  return openRunFolder(env, { repo, ticket }).run(runId).pack.read();
}
