import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

import type { Config } from '../config/schema.js';
import type { Ticket } from '../ports/ticket-source.js';
import { writeSecureFile } from '../run-folder/files.js';
import { runFolderPath } from '../run-folder/path.js';
import { splitCriteria, type PlanCriterion } from './contract.js';

interface ContextPackOptions {
  env: NodeJS.ProcessEnv;
  repo: string;
  /** The ticket slug that names the run folder. */
  ticket: string;
  fetched: Ticket;
  flow: string;
  tier: string;
  baseCommit: string;
  gates: Config['gates'];
  gatesCwd: string;
  protectedGlobs: readonly string[];
  forbiddenGlobs: readonly string[];
}

/** Writes `<run folder>/context/pack.json` for the planner and returns its path and the numbered criteria. */
export function writeContextPack(options: ContextPackOptions) {
  const { fetched } = options;
  const criteria = splitCriteria(fetched.acceptanceCriteria);
  const pack = {
    schema_version: 1,
    key: fetched.key,
    summary: fetched.summary,
    description: fetched.description,
    acceptance_criteria: fetched.acceptanceCriteria,
    criteria,
    status: fetched.status,
    labels: fetched.labels ?? [],
    links: fetched.links ?? [],
    flow: options.flow,
    tier: options.tier,
    base_commit: options.baseCommit,
    gates: options.gates,
    gates_cwd: options.gatesCwd,
    protected_globs: options.protectedGlobs,
    forbidden_globs: options.forbiddenGlobs,
  };
  const path = join(runFolderPath(options.env, options.repo, options.ticket), 'context', 'pack.json');
  writeSecureFile(path, `${JSON.stringify(pack, null, 2)}\n`);
  return { path, criteria };
}

const contextPackSchema = z.object({
  criteria: z.array(z.object({ ac: z.number().int(), text: z.string() })),
  protected_globs: z.array(z.string()),
});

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
  const path = join(runFolderPath(env, repo, ticket), 'context', 'pack.json');
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
  const result = contextPackSchema.safeParse(raw);
  return result.success ? { path, criteria: result.data.criteria, protectedGlobs: result.data.protected_globs } : undefined;
}
