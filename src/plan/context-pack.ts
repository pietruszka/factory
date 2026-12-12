import { openRunFolder, type ContextPackInput } from '../run-folder/folder.js';
import { type PlanCriterion } from './contract.js';

export interface ContextPackOptions extends ContextPackInput {
  env: NodeJS.ProcessEnv;
  repo: string;
  /** The ticket slug that names the run folder. */
  ticket: string;
}

/** Writes `<run folder>/context/pack.json` for the planner and returns its path and the numbered criteria. */
export function writeContextPack(options: ContextPackOptions) {
  const { env, repo, ticket, ...input } = options;
  return openRunFolder(env, { repo, ticket }).pack.write(input);
}

interface ReadContextPackOptions {
  env: NodeJS.ProcessEnv;
  repo: string;
  ticket: string;
}

/** The pack's path, criteria and protected globs, or undefined when the file is missing, unreadable or not a pack. */
export function readContextPack({
  env,
  repo,
  ticket,
}: ReadContextPackOptions): { path: string; criteria: PlanCriterion[]; protectedGlobs: readonly string[] } | undefined {
  return openRunFolder(env, { repo, ticket }).pack.read();
}
