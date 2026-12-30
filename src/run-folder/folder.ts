import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import type { Config } from '../config/schema.js';
import { splitCriteria, type PlanCriterion } from '../plan/contract.js';
import type { Ticket } from '../ports/ticket-source.js';
import { createRunFolder } from './create.js';
import { DIR_MODE, writeSecureFile } from './files.js';
import { assertSlug, runFolderInvalid, runFolderPath } from './path.js';

const refinementSchema = z.object({
  decisions: z.string(),
  refined_acs: z.string(),
  /** The approved mockup, one PNG per frame. Empty for a ticket without UI. */
  mockup_pngs: z.array(z.string()),
  /** Questions left open at approval. Approving accepted the recommended answer. */
  accepted_answers: z.array(z.object({ question: z.string(), answer: z.string() })),
});

export type Refinement = z.infer<typeof refinementSchema>;

export interface ContextPackInput {
  fetched: Ticket;
  flow: string;
  tier: string;
  baseCommit: string;
  gates: Config['gates'];
  gatesCwd: string;
  protectedGlobs: readonly string[];
  forbiddenGlobs: readonly string[];
  /** The approved flow C run this pack is planned from. */
  refinement?: Refinement | undefined;
  /** Set when the ticket does not settle the files: then the plan's allowed paths must stay below T2. */
  riskTiers?: Config['risk_tiers'] | undefined;
}

/** Relative name of the approval file in a run folder. */
export const PLAN_APPROVED_FILE = 'plan.approved';

export interface RunFolder {
  /** `<runsRoot>/<repo>/<ticket>`. Pure. Does not check that the folder exists. */
  readonly path: string;
  /** Calls `createRunFolder({ env, repo, ticket, workRepoPath })` and returns its path. */
  create(workRepoPath?: string): string;
  /**
   * The moved `existingRunFolder` check. Same `run_folder_invalid` message, `where` and `next`.
   * Returns `path`.
   */
  require(): string;
  /** `runId` must be a slug. Invalid → `run_folder_invalid`, exit 2, `where` `runId`. Creates nothing. */
  run(runId: string): RunScopedFolder;
}

export interface RunScopedFolder {
  readonly runId: string;
  /** Absolute `<runsRoot>/<repo>/<ticket>/runs/<runId>`. Pure. Creates nothing. */
  readonly path: string;
  /** Creates `runs/<runId>/` with `context/` and `evidence/gates/`. Ticket folder must already exist. */
  create(): string;
  /** `run_folder_invalid` if the per-run folder is missing. */
  require(): string;
  readonly plan: {
    readonly path: string;
    /** UTF-8 text, or `undefined` when the read throws. Same as the local `readText` helpers. */
    read(): string | undefined;
  };
  readonly planApproved: {
    readonly path: string;
    /** UTF-8 text, or `undefined` when the read throws. Same as `plan.read()`. */
    read(): string | undefined;
  };
  readonly pack: {
    readonly path: string;
    read(): ReadPack | undefined;
    write(input: ContextPackInput): { path: string; criteria: PlanCriterion[] };
  };
  readonly diff: {
    readonly path: string;
    /** `require()`, then `writeSecureFile` of the patch, then the path. Mode 0600. */
    write(diff: string): string;
  };
  readonly frozenTests: {
    /** Pure join. Does not call `require()`. */
    readonly path: string;
  };
  /** The snapshot and write scope of the attempt that runs now. Gone once that attempt is checked. */
  readonly writeScope: {
    readonly path: string;
  };
  /** The factory process that works on the run. */
  readonly owner: {
    readonly path: string;
  };
  readonly ticket: {
    readonly path: string;
  };
  /** The pull request a review run was started from. */
  readonly pullRequest: {
    readonly path: string;
  };
  readonly report: {
    readonly path: string;
  };
  readonly review: {
    readonly path: string;
  };
  /** Flow F: the data `review.md` was built from. */
  readonly reviewJson: {
    readonly path: string;
  };
  /** Flow C: the validated grill reply, which the three markdown files are rendered from. */
  readonly grill: {
    readonly path: string;
  };
  /** Flow C: the answers with their citations, and the You Decide defaults. */
  readonly decisions: {
    readonly path: string;
  };
  /** Flow C: the numbered criteria with their check, the open risks and what is out of scope. */
  readonly refinedAcs: {
    readonly path: string;
  };
  /** Flow C: the open questions, each with a recommended answer. */
  readonly questions: {
    readonly path: string;
  };
  /** Flow C: the mockup source, its PNG exports, and the copies of the `--ref` images. */
  readonly figcraft: {
    readonly file: string;
    readonly exportDir: string;
    readonly refsDir: string;
  };
  readonly gates: {
    readonly dir: string;
  };
  readonly evidenceInput: {
    readonly dir: string;
  };
  /** The approved mockup of `--mockup`. The file is absent when the run has none. */
  readonly mockup: {
    readonly path: string;
  };
  /** The explorer's evidence: the browser trace and video, and the actions and verdicts that a resume goes on from. */
  readonly explore: {
    readonly dir: string;
    readonly steps: string;
  };
  /** The mockup verifier's evidence: the UI screenshots. */
  readonly verify: {
    readonly dir: string;
  };
}

const contextPackSchema = z.object({
  criteria: z.array(z.object({ ac: z.number().int(), text: z.string() })),
  protected_globs: z.array(z.string()),
  flow: z.string().default('A'),
  refinement: refinementSchema.optional(),
  risk_tiers: z.record(z.string(), z.array(z.string())).optional(),
});

export interface ReadPack {
  path: string;
  criteria: PlanCriterion[];
  protectedGlobs: readonly string[];
  flow: string;
  refinement?: Refinement | undefined;
  riskTiers?: Config['risk_tiers'] | undefined;
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** Same refusal `existingRunFolder` threw: the folder must already exist. */
function requireFolder(path: string): string {
  if (!existsSync(path)) {
    throw runFolderInvalid(
      `The run folder ${path} does not exist.`,
      path,
      'Create it first with createRunFolder, then write into it.',
    );
  }
  return path;
}

function readPack(path: string): ReadPack | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
  const result = contextPackSchema.safeParse(raw);
  if (!result.success) return undefined;
  const { criteria, protected_globs, flow, refinement, risk_tiers } = result.data;
  return { path, criteria, protectedGlobs: protected_globs, flow, refinement, riskTiers: risk_tiers };
}

function writePack(path: string, input: ContextPackInput) {
  const { fetched } = input;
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
    flow: input.flow,
    tier: input.tier,
    base_commit: input.baseCommit,
    gates: input.gates,
    gates_cwd: input.gatesCwd,
    protected_globs: input.protectedGlobs,
    forbidden_globs: input.forbiddenGlobs,
    refinement: input.refinement,
    risk_tiers: input.riskTiers,
  };
  writeSecureFile(path, `${JSON.stringify(pack, null, 2)}\n`);
  return { path, criteria };
}

function openScoped(ticketPath: string, runId: string): RunScopedFolder {
  assertSlug('runId', runId);
  const path = join(ticketPath, 'runs', runId);
  const planPath = join(path, 'plan.md');
  const planApprovedPath = join(path, PLAN_APPROVED_FILE);
  const packPath = join(path, 'context', 'pack.json');
  const diffPath = join(path, 'evidence', 'diff.patch');
  return {
    runId,
    path,
    create() {
      requireFolder(ticketPath);
      mkdirSync(path, { recursive: true, mode: DIR_MODE });
      mkdirSync(join(path, 'context'), { recursive: true, mode: DIR_MODE });
      mkdirSync(join(path, 'evidence', 'gates'), { recursive: true, mode: DIR_MODE });
      chmodSync(path, DIR_MODE);
      chmodSync(join(path, 'context'), DIR_MODE);
      chmodSync(join(path, 'evidence'), DIR_MODE);
      chmodSync(join(path, 'evidence', 'gates'), DIR_MODE);
      return path;
    },
    require() {
      return requireFolder(path);
    },
    plan: {
      path: planPath,
      read() {
        return readText(planPath);
      },
    },
    planApproved: {
      path: planApprovedPath,
      read() {
        return readText(planApprovedPath);
      },
    },
    pack: {
      path: packPath,
      read() {
        return readPack(packPath);
      },
      write(input) {
        return writePack(packPath, input);
      },
    },
    diff: {
      path: diffPath,
      write(diff) {
        requireFolder(path);
        writeSecureFile(diffPath, diff);
        return diffPath;
      },
    },
    frozenTests: { path: join(path, 'frozen-tests.json') },
    writeScope: { path: join(path, 'write-scope.json') },
    owner: { path: join(path, 'owner.json') },
    ticket: { path: join(path, 'ticket.json') },
    pullRequest: { path: join(path, 'pull_request.json') },
    report: { path: join(path, 'report.md') },
    review: { path: join(path, 'review.md') },
    reviewJson: { path: join(path, 'review.json') },
    grill: { path: join(path, 'grill.json') },
    decisions: { path: join(path, 'decisions.md') },
    refinedAcs: { path: join(path, 'refined-acs.md') },
    questions: { path: join(path, 'questions.md') },
    figcraft: { file: join(path, 'mockup.figcraft'), exportDir: join(path, 'mockup'), refsDir: join(path, 'context', 'refs') },
    gates: { dir: join(path, 'evidence', 'gates') },
    evidenceInput: { dir: join(path, 'evidence', 'input') },
    mockup: { path: join(path, 'context', 'mockup.png') },
    verify: { dir: join(path, 'verify') },
    explore: { dir: join(path, 'explore'), steps: join(path, 'explore', 'steps.json') },
  };
}

/** Pure: checks `repo` and `ticket` once through `runFolderPath` and creates nothing. */
export function openRunFolder(env: NodeJS.ProcessEnv, ids: { repo: string; ticket: string }): RunFolder {
  const { repo, ticket } = ids;
  const path = runFolderPath(env, repo, ticket);
  return {
    path,
    create(workRepoPath?: string) {
      return createRunFolder({ env, repo, ticket, workRepoPath });
    },
    require() {
      return requireFolder(path);
    },
    run(runId: string) {
      return openScoped(path, runId);
    },
  };
}
