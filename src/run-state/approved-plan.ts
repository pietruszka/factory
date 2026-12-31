import { readFileSync } from 'node:fs';

import { refused } from '../platform/errors.js';
import { validatePlan, type AcCheck, type PlanEvidence, type PlanPart, type PlanRepro } from '../plan/contract.js';
import { readContextPack } from '../plan/context-pack.js';
import { openRunFolder, type ReadPack } from '../run-folder/folder.js';
import { evidenceOf } from '../run-folder/intake.js';
import type { Run } from '../session/run.js';

/** A run's checked `plan.md` with the inputs it was checked against. The approval itself is `openPlanApproval`. */
export interface ApprovedPlan {
  /** `plan.md` in the run folder. */
  path: string;
  /** Its `protectedGlobs` were saved when the run was planned. A later config change does not alter them. */
  pack: ReadPack;
  allowedPaths: readonly string[];
  denyPaths: readonly string[];
  checks: readonly AcCheck[];
  /** In build order, never empty. A plan without `parts` has one that covers everything. */
  parts: readonly PlanPart[];
  /** Flow E only. */
  repro: PlanRepro | undefined;
  /** The `--evidence` file of a flow E run. */
  evidence: PlanEvidence | undefined;
  /** The blocking questions. A plan that has one cannot be approved. */
  questions: readonly string[];
}

interface OpenApprovedPlanOptions {
  /**
   * Text of a file at the base commit, for the "test is new" check. Only an approval passes it: a resume moves the
   * base commit to the worktree's HEAD, which may already hold the reproduction test.
   */
  baseText?: (path: string) => string | undefined;
}

/** The run's context pack. Refuses (exit 2) when it is missing or unreadable. */
export function requirePack(run: Run): ReadPack {
  const { repo, ticket, runId } = run;
  const { env } = run.context;
  const pack = readContextPack({ env, repo, ticket, runId });
  if (pack !== undefined) return pack;
  throw refused({
    code: 'pack_missing',
    message: `Run ${runId} has no readable context pack, so the plan cannot be checked.`,
    where: openRunFolder(env, { repo, ticket }).run(runId).pack.path,
    next: `Run \`factory plan ${ticket}\` again.`,
    nextCommand: `factory plan ${ticket}`,
  });
}

/** Reads the run's `plan.md`, context pack and evidence, and checks the plan. Refuses (exit 2) when it is not valid. */
export function openApprovedPlan(run: Run, options: OpenApprovedPlanOptions = {}): ApprovedPlan {
  const { repo, ticket, runId, flow } = run;
  const { env } = run.context;
  const pack = requirePack(run);
  const { path } = openRunFolder(env, { repo, ticket }).run(runId).plan;
  const evidence = evidenceOf({ env, repo, ticket, runId });
  const verdict = validatePlan({
    ...options,
    markdown: readFileSync(path, 'utf8'),
    criteria: pack.criteria,
    protectedGlobs: pack.protectedGlobs,
    riskTiers: pack.riskTiers,
    flow,
    evidence: evidence?.name,
  });
  if (!verdict.ok) {
    throw refused({
      code: 'plan_invalid',
      message: verdict.error,
      where: 'plan.md',
      next: `Fix plan.md, then run \`factory approve ${ticket}\` again.`,
      nextCommand: `factory approve ${ticket}`,
    });
  }
  const { allowed_paths, deny_paths, ac_checks, parts, repro } = verdict.plan;
  return { path, pack, allowedPaths: allowed_paths, denyPaths: deny_paths, checks: ac_checks, parts, repro, evidence, questions: verdict.questions };
}
