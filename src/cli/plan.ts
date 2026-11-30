import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { createCursorAgentRuntime } from '../adapters/cursor-agent.js';
import { FACTORY_INIT_COMMAND, MODEL_MISSING_NEXT } from '../config/init-next.js';
import { loadConfig } from '../config/load.js';
import { flowCaps } from '../cost/caps.js';
import type { Config } from '../config/schema.js';
import { openEventLog, openEventLogReadOnly, type EventLog } from '../event-log/open.js';
import { createSystemDeps, type Deps } from '../platform/deps.js';
import { FactoryError, refused } from '../platform/errors.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { preflight } from '../preflight/preflight.js';
import { loadModelCatalogFromCli, type ModelCatalogLoader } from '../preflight/models.js';
import { writeContextPack } from '../plan/context-pack.js';
import { createAcliTicketSource } from '../ports/acli-ticket-source.js';
import { createPosixProcessTable, type ProcessTable } from '../ports/process-table.js';
import { runCommand, type RunCommand } from '../ports/run-command.js';
import { createPosixSpawner, type Spawner } from '../ports/spawner.js';
import type { TicketSource } from '../ports/ticket-source.js';
import { route } from '../router/route.js';
import { createRunFolder } from '../run-folder/create.js';
import { intakeTicket } from '../run-folder/intake.js';
import { isSlug, runFolderPath } from '../run-folder/path.js';
import type { RunStateContext } from '../run-state/context.js';
import { runPlan } from '../run-state/plan.js';
import { startRun } from '../run-state/start.js';
import { transition } from '../run-state/transition.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import { createWorktree } from '../worktree/create.js';
import { runGit } from '../worktree/git.js';
import { worktreePath } from '../worktree/path.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { checkoutRoot, repoNameOf } from './checkout.js';
import { EXIT_CODES } from './exit-codes.js';
import type { CommandDef } from './router.js';
import { runGitVersion, type EnvironmentProbe } from './version-check.js';

export interface PlanCommandOptions {
  deps?: Deps;
  /** The ticket system. Without it the ticket is read through the default ticket source. */
  source?: TicketSource;
  /** Runs the live ticket source when no `source` is injected. Ignored when `source` is given. */
  run?: RunCommand;
  /** Receives the log the command just opened, so a fake shares that connection. */
  runtime?: (bindings: { deps: Deps; log: EventLog; spawner: Spawner; processTable: ProcessTable }) => WorkerRuntime;
  model?: string;
  probe?: EnvironmentProbe;
  loadCatalog?: ModelCatalogLoader;
  writeScope?: WriteScopeOptions;
}

/** Write scope from the loaded config, with its scratch folder inside the factory home. */
function defaultWriteScope(env: NodeJS.ProcessEnv, config: Config): WriteScopeOptions {
  const tempDir = join(resolveFactoryPaths(env).home, 'tmp');
  mkdirSync(tempDir, { recursive: true });
  const { protected_globs, role_write_globs, snapshot_ignore } = config;
  return { config: { protected_globs, role_write_globs, snapshot_ignore }, tempDir };
}

/** `factory plan <ticket>`: preflight, intake and the plan step, then wait for approval. */
export function createPlanCommand(options: PlanCommandOptions = {}): CommandDef {
  return {
    description: 'Plan a ticket: snapshot it, write plan.md and wait for approval.',
    positionals: ['ticket'],
    run: async ({ positionals, cwd, packageVersion }) => {
      const ticket = positionals[0] ?? '';
      if (!isSlug(ticket)) {
        throw refused({
          code: 'ticket_invalid',
          message: `The ticket "${ticket}" is not a valid ticket key. Use letters, digits, ".", "_" or "-" only.`,
          where: 'ticket',
          next: 'Pass the ticket key, for example `factory plan FE-123`.',
        });
      }
      const env = process.env;
      const deps = options.deps ?? createSystemDeps();
      const checkout = checkoutRoot(env, cwd, 'plan');
      const repo = repoNameOf(env, checkout);
      const loaded = loadConfig({ env, repoPath: checkout });
      const config = loaded.config;
      const model = options.model ?? config.models.planner?.model;
      if (model === undefined) {
        throw refused({
          code: 'model_missing',
          message: 'No planner model is configured.',
          where: 'models.planner',
          next: MODEL_MISSING_NEXT,
          nextCommand: FACTORY_INIT_COMMAND,
        });
      }
      const head = runGit(env, checkout, ['rev-parse', 'HEAD'], { profile: 'user' });
      if (!head.ok) {
        throw refused({
          code: 'checkout_invalid',
          message: `git could not read HEAD of ${checkout}: ${head.stderr}`,
          where: checkout,
          next: 'Make a commit in the work repo, then run `factory plan` again.',
        });
      }
      const baseCommit = head.stdout;

      const source = options.source ?? createAcliTicketSource({ run: options.run ?? runCommand });
      const fetched = await source.fetchTicket(ticket);
      const result = route(fetched, config.risk_tiers);

      // The writer creates the event log, so it opens first.
      const log = openEventLog({ env, deps, factoryVersion: packageVersion });
      try {
        const reader = openEventLogReadOnly({ env });
        try {
          const context: RunStateContext = { env, deps, log, reader };
          const { run_id: runId } = startRun(
            context,
            {
              repo,
              ticket,
              flow: result.flow,
              tier: result.tier,
              base_commit: baseCommit,
              config_hash: loaded.hash.digest,
              factory_version: packageVersion,
            },
            // Only A, E, F and H have caps; for the other flows `flowCaps` would throw `unknown_flow`.
            Object.hasOwn(config.caps, result.flow) ? { caps: config.caps } : {},
          );
          // A stopped route needs no preflight, run folder, context pack or worktree; only the accept path sets `pack`.
          let pack!: ReturnType<typeof writeContextPack>;
          if (result.decision === 'accept') {
            await preflight({
              env,
              repoPath: checkout,
              deps,
              probe: options.probe ?? { processVersion: process.version, runGitVersion },
              loadCatalog: options.loadCatalog ?? ((clis, wanted) => loadModelCatalogFromCli(clis, wanted, env)),
              run: { context, runId },
            });
            createRunFolder({ env, repo, ticket, workRepoPath: checkout });
            // Intake fetches again; this returns the ticket already read, so the source is read once.
            await intakeTicket({ env, repo, ticket, source: { fetchTicket: () => Promise.resolve(fetched) } });
            pack = writeContextPack({
              env,
              repo,
              ticket,
              fetched,
              flow: result.flow,
              tier: result.tier,
              baseCommit,
              gates: config.gates,
              gatesCwd: config.gates_cwd,
              protectedGlobs: config.protected_globs,
              forbiddenGlobs: config.forbidden_globs,
            });
          }
          transition(context, runId, 'routing');
          log.appendEvent({
            run_id: runId,
            type: 'route',
            payload: {
              flow: result.flow,
              tier: result.tier,
              size: result.size,
              clarity: result.clarity,
              ui_involvement: result.uiInvolvement,
              contract_need: result.contractNeed,
              rule: result.rule,
              decision: result.decision,
              reason: result.reason,
              next: result.next,
              paths: result.paths,
            },
          });
          if (result.decision !== 'accept') {
            const status = result.decision;
            transition(context, runId, status);
            log.appendEvent({ run_id: runId, type: 'run_stop', status, payload: { next: result.next } });
            type RouteStop = { code: string; message: string; where: string; next: string; nextCommand?: string };
            const stop: RouteStop = {
              code: status === 'refused' ? 'route_refused' : 'route_questions',
              message: result.reason,
              where: 'routing',
              next: result.next,
            };
            if (result.rule === 'risk_tiers_missing') stop.nextCommand = FACTORY_INIT_COMMAND;
            throw status === 'refused' ? refused(stop) : new FactoryError({ ...stop, exitCode: EXIT_CODES.needsAttention });
          }
          createWorktree({ env, deps, log, reader, runId, repo, ticket, repoPath: checkout, baseCommit });

          const processTable = createPosixProcessTable();
          const spawner = createPosixSpawner({ processTable, deps });
          const runtime =
            options.runtime?.({ deps, log, spawner, processTable }) ??
            createCursorAgentRuntime({ spawner, processTable, deps, eventLog: log });
          const writeScope = options.writeScope ?? defaultWriteScope(env, config);
          const outcome = await runPlan({
            ...context,
            runtime,
            runId,
            worktree: worktreePath(env, repo, ticket),
            model,
            writeScope,
            packPath: pack.path,
            criteria: pack.criteria,
            protectedGlobs: config.protected_globs,
            cost: { rateTable: config.rate_table, minutes: flowCaps(config.caps, result.flow).minutes, expectedUsage: [] },
          });

          if (outcome.error !== undefined) {
            throw new FactoryError({
              code: 'plan_invalid',
              message: outcome.error,
              where: 'plan.md',
              next: `Read the error, then run \`factory plan ${ticket}\` again.`,
              exitCode: EXIT_CODES.needsAttention,
            });
          }
          if (outcome.status !== 'awaiting_approval') {
            throw new FactoryError({
              code: outcome.status === 'breach' ? 'plan_breach' : 'plan_stopped',
              message: `The plan step for ${ticket} stopped as ${outcome.status}.`,
              where: 'plan',
              next: `Check the run with \`factory status ${ticket}\`.`,
              nextCommand: `factory status ${ticket}`,
              exitCode: outcome.status === 'breach' ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
            });
          }
          const questions = outcome.questions ?? [];
          const commandResult = {
            message: `Planned ${ticket} (run ${runId}); it is awaiting_approval${
              questions.length === 0 ? '.' : ` and not approvable.\n${questions.join('\n')}`
            }`,
            data: {
              run_id: runId,
              ticket,
              repo,
              status: outcome.status,
              run_folder: runFolderPath(env, repo, ticket),
              approvable: questions.length === 0,
              open_questions: questions,
            },
          };
          if (outcome.nextCommand !== undefined) return { ...commandResult, nextCommand: outcome.nextCommand };
          return commandResult;
        } finally {
          reader.close();
        }
      } finally {
        log.close();
      }
    },
  };
}

export const planCommand: CommandDef = createPlanCommand();
