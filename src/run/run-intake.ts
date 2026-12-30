import type { RepoName } from '../cli/checkout.js';
import type { EnvironmentProbe } from '../cli/version-check.js';
import type { Config } from '../config/schema.js';
import { writeContextPack } from '../plan/context-pack.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError } from '../platform/errors.js';
import type { TicketKey } from '../platform/ticket-key.js';
import type { BrowserDriver } from '../ports/browser-session.js';
import type { Ticket } from '../ports/ticket-source.js';
import type { ModelCatalogLoader } from '../preflight/models.js';
import { preflight } from '../preflight/preflight.js';
import type { RouteResult } from '../router/route.js';
import { createRunFolder } from '../run-folder/create.js';
import type { EvidenceInput } from '../run-folder/evidence-input.js';
import { openRunFolder, type ContextPackInput, type RunScopedFolder } from '../run-folder/folder.js';
import { intakeTicket } from '../run-folder/intake.js';
import type { MockupInput } from '../run-folder/mockup-input.js';
import { claimRun } from '../run-state/claim.js';
import { stop, type Run } from '../session/run.js';
import type { Session } from '../session/session.js';
import { openWorktree, type Worktree } from '../worktree/handle.js';

/** What `factory plan`, `factory refine` and `factory review` already resolved the same way. */
interface IntakeOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  checkout: string;
  repo: RepoName;
  config: Config;
  configHash: string;
  packageVersion: string;
  probe: EnvironmentProbe;
  loadCatalog: ModelCatalogLoader;
}

interface IntakeStart extends Pick<RouteResult, 'flow' | 'tier'> {
  /** `runs.ticket`, which names the run folder: the ticket, or the PR URL of a review. */
  key: string;
  baseCommit: string;
  /** The command to run again after a failed start. */
  command: string;
  /** Saved as the `route` event. A review without a ticket has none. */
  route: RouteResult | undefined;
  /** When `route()` ran, for the event. */
  routedAt?: { started_at: string; ended_at: string };
}

type PackInput = Pick<ContextPackInput, 'fetched' | 'refinement' | 'riskTiers' | 'protectedGlobs'>;

interface PrepareInput<T> {
  ticket: TicketKey;
  /** The ticket already read, so the source is read once. */
  fetched: Ticket;
  evidence?: EvidenceInput | undefined;
  mockup?: MockupInput | undefined;
  /** Only flow C has a `context` phase. */
  contextPhase?: boolean;
  /** Lets preflight warn about video. */
  pages?: Pick<BrowserDriver, 'hasVideo'> | undefined;
  /** The command's own steps, after `ticket.json` is written and before the worktree. */
  beforeWorktree: (writePack: (input: PackInput) => ReturnType<typeof writeContextPack>) => T;
}

interface RunIntake {
  run: Run;
  folder: RunScopedFolder;
  /** Preflight, the run folder, `ticket.json`, `beforeWorktree` and the worktree. */
  prepare: <T>(input: PrepareInput<T>) => Promise<{ worktree: Worktree; before: T; warnings: readonly string[] }>;
  /** Runs one more start step. A failure stops the run as `refused`, unless it already stopped or left the start phases. */
  guard: <T>(step: () => T | Promise<T>) => Promise<T>;
}

/** Starts a run and saves its route. A start step that fails ends the run as `refused`, which frees the ticket's active slot. */
export async function openRunIntake(session: Session, options: IntakeOptions, start: IntakeStart): Promise<RunIntake> {
  const { env, deps, checkout, repo, config } = options;
  const { key, flow, tier, baseCommit, route } = start;
  const run = session.startRun(
    { repo, ticket: key, flow, tier, base_commit: baseCommit, config_hash: options.configHash, factory_version: options.packageVersion },
    // Only A, C, E, F and H have caps; for the other flows `flowCaps` would throw `unknown_flow`.
    Object.hasOwn(config.caps, flow) ? { caps: config.caps } : {},
  );
  const { runId, context } = run;
  const folder = openRunFolder(env, { repo, ticket: key }).run(runId);

  const guard: RunIntake['guard'] = async (step) => {
    try {
      return await step();
    } catch (error) {
      // Preflight or the step itself may already have stopped the run.
      if (['preflight', 'routing', 'context'].includes(run.status())) {
        stop(run, 'refused', { next: error instanceof FactoryError ? error.next : `Run ${start.command} again.` });
      }
      throw error;
    }
  };

  if (route !== undefined) {
    await guard(() =>
      session.log.appendEvent({
        run_id: runId,
        type: 'route',
        ...start.routedAt,
        payload: {
          flow: route.flow,
          tier: route.tier,
          size: route.size,
          clarity: route.clarity,
          ui_involvement: route.uiInvolvement,
          contract_need: route.contractNeed,
          rule: route.rule,
          decision: route.decision,
          reason: route.reason,
          next: route.next,
          paths: route.paths,
        },
      }),
    );
  }

  return {
    run,
    folder,
    guard,
    prepare: (input) =>
      guard(async () => {
        const { warnings = [] } = await preflight({
          env,
          repoPath: checkout,
          deps,
          probe: options.probe,
          loadCatalog: options.loadCatalog,
          pages: input.pages,
          run: { context, runId },
        });
        run.transition('routing');
        if (input.contextPhase === true) run.transition('context');
        createRunFolder({ env, repo, ticket: key, workRepoPath: checkout });
        folder.create();
        await claimRun(run);
        await intakeTicket({
          env,
          repo,
          ticket: input.ticket,
          runKey: key,
          runId,
          source: { fetchTicket: () => Promise.resolve(input.fetched) },
          evidence: input.evidence,
          mockup: input.mockup,
          viewports: config.ui?.viewports,
        });
        const before = input.beforeWorktree((pack) =>
          writeContextPack({
            env,
            repo,
            ticket: key,
            runId,
            flow,
            tier,
            baseCommit,
            gates: config.gates,
            gatesCwd: config.gates_cwd,
            forbiddenGlobs: config.forbidden_globs,
            ...pack,
          }),
        );
        const worktree = openWorktree({ env, deps, log: session.log, reader: session.reader, config }, { repo, ticket: key, runId });
        worktree.create({ repoPath: checkout, baseCommit });
        return { worktree, before, warnings };
      }),
  };
}
