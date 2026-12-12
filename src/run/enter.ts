import { existsSync } from 'node:fs';

import type { RepoName } from '../cli/checkout.js';
import { EXIT_CODES } from '../cli/exit-codes.js';
import type { PlanCommandOptions } from '../cli/plan.js';
import { plannerBindings, plannerModel } from '../cli/planner-setup.js';
import { FACTORY_INIT_COMMAND } from '../config/init-next.js';
import type { GateRunner } from '../gates/gate.js';
import type { Config } from '../config/schema.js';
import type { CostOptions } from '../cost/types.js';
import { openEventLog, openEventLogReadOnly, prependUpgradeWarnings, type EventLog, type EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError, refused } from '../platform/errors.js';
import type { TicketKey } from '../platform/ticket-key.js';
import { jsonText } from '../platform/json.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { writeContextPack } from '../plan/context-pack.js';
import { preflight } from '../preflight/preflight.js';
import type { ModelCatalogLoader } from '../preflight/models.js';
import type { CodeHost } from '../ports/code-host.js';
import { createGateCommandRunner, runShellCommand } from '../ports/shell-command.js';
import type { TicketSource } from '../ports/ticket-source.js';
import { route } from '../router/route.js';
import { createRunFolder } from '../run-folder/create.js';
import { assertTicketUnchanged, changedTicketFields, intakeTicket, readTicketSnapshot } from '../run-folder/intake.js';
import { openRunFolder } from '../run-folder/folder.js';
import { assertApprovalCurrent } from '../run-state/approval.js';
import type { RunStateContext } from '../run-state/context.js';
import { findLatestRun, type FoundRun } from '../run-state/find-run.js';
import { runPlan } from '../run-state/plan.js';
import { startRun } from '../run-state/start.js';
import { transition } from '../run-state/transition.js';
import { createWorktree } from '../worktree/create.js';
import { runGit } from '../worktree/git.js';
import type { CommandRunner } from '../worktree/install.js';
import { requireRecordedWorktree } from '../worktree/recorded.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import type { EnvironmentProbe } from '../cli/version-check.js';
import { runBuild } from './build.js';

interface EnterTicketOptions {
  command: 'plan' | 'run';
  env: NodeJS.ProcessEnv;
  deps: Deps;
  checkout: string;
  repo: RepoName;
  config: Config;
  configHash: string;
  ticket: TicketKey;
  packageVersion: string;
  source: TicketSource;
  runtime?: PlanCommandOptions['runtime'];
  model?: string;
  probe: EnvironmentProbe;
  loadCatalog: ModelCatalogLoader;
  writeScope?: WriteScopeOptions;
  installRun?: CommandRunner;
  gateRun?: GateRunner;
  cost?: CostOptions;
  codeHost: CodeHost;
}

/** The planning sequence of `factory plan`, and of `factory run` when there is no run to continue. */
async function planTicket(options: EnterTicketOptions) {
  const { env, deps, checkout, repo, config, ticket, packageVersion, source } = options;
  const model = plannerModel({ config, model: options.model });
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

  const fetched = await source.fetchTicket(ticket);
  const routeStartedAt = deps.toIso(deps.now());
  const result = route(fetched, config.risk_tiers);
  // The route row needs the run id, so these times are taken around route() and written once that id exists.
  const routeEndedAt = deps.toIso(deps.now());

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
          config_hash: options.configHash,
          factory_version: packageVersion,
        },
        // Only A, E, F and H have caps; for the other flows `flowCaps` would throw `unknown_flow`.
        Object.hasOwn(config.caps, result.flow) ? { caps: config.caps } : {},
      );
      log.appendEvent({
        run_id: runId,
        type: 'route',
        started_at: routeStartedAt,
        ended_at: routeEndedAt,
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
      // A stopped route needs no preflight, run folder, context pack or worktree; only the accept path sets `pack`.
      let pack!: ReturnType<typeof writeContextPack>;
      if (result.decision === 'accept') {
        await preflight({
          env,
          repoPath: checkout,
          deps,
          probe: options.probe,
          loadCatalog: options.loadCatalog,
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
      try {
        createWorktree({ env, deps, log, reader, runId, repo, ticket, repoPath: checkout, baseCommit });
      } catch (error) {
        const next = error instanceof FactoryError ? error.next : `Run factory plan ${ticket} again.`;
        log.appendEvent({ run_id: runId, type: 'run_stop', status: 'refused', payload: { next } });
        transition(context, runId, 'refused');
        throw error;
      }

      const bindings = plannerBindings({
        env,
        deps,
        config,
        flow: result.flow,
        log,
        runtime: options.runtime,
        writeScope: options.writeScope,
      });
      const outcome = await runPlan({
        ...context,
        runtime: bindings.runtime,
        runId,
        worktree: requireRecordedWorktree(reader, runId, ticket),
        model,
        writeScope: bindings.writeScope,
        packPath: pack.path,
        criteria: pack.criteria,
        protectedGlobs: config.protected_globs,
        riskTiers: config.risk_tiers,
        cost: bindings.cost,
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
        message: prependUpgradeWarnings(
          log.upgradeWarnings,
          `Planned ${ticket} (run ${runId}); it is awaiting_approval${
            questions.length === 0 ? '.' : ` and not approvable.\n${questions.join('\n')}`
          }`,
        ),
        data: {
          run_id: runId,
          ticket,
          repo,
          status: outcome.status,
          run_folder: openRunFolder(env, { repo, ticket }).path,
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
}

/** The draft PR of a passed run, in the words of the refusal. The number and url come from the stored `draft_pr` row. */
function draftPrText(reader: EventLogReadOnly, runId: string): string {
  const row = reader.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'draft_pr' ORDER BY id DESC LIMIT 1", runId)[0];
  if (row === undefined || !jsonText.safeParse(row.payload_json).success) return 'There is no stored draft PR.';
  const { number, url } = readPayload(row, 'draft_pr');
  return `Draft PR #${number}${url === undefined ? '' : ` ${url}`}.`;
}

/** Re-reads the ticket and compares it with `ticket.json`. A change is named by field and recorded as `ticket_check`. */
async function assertTicketCurrent(options: EnterTicketOptions, log: EventLog, runId: string): Promise<void> {
  const { env, repo, ticket } = options;
  const snapshot = readTicketSnapshot({ env, repo, ticket });
  if (snapshot === undefined) {
    throw new FactoryError({
      code: 'ticket_snapshot_missing',
      message: `Run ${runId} has no ticket.json, so the ticket cannot be re-read. Re-plan with factory plan ${ticket}.`,
      where: 'ticket.json',
      next: `Re-plan with factory plan ${ticket}.`,
      nextCommand: `factory plan ${ticket}`,
      exitCode: 2,
    });
  }
  const fresh = await options.source.fetchTicket(ticket);
  try {
    assertTicketUnchanged({ hash: { digest: snapshot.hash.digest } }, fresh);
  } catch (error) {
    if (!(error instanceof FactoryError) || error.code !== 'ticket_changed') throw error;
    const changed = changedTicketFields(snapshot.ticket, fresh);
    // No counted field differs, so the stored digest itself does not match the stored fields.
    const detail = changed.length === 0 ? 'the stored digest does not match its stored fields' : changed.join(', ');
    log.appendEvent({ run_id: runId, type: 'ticket_check', payload: { ok: false, changed } });
    throw new FactoryError({
      code: 'ticket_changed',
      message: `Ticket changed since the snapshot (${detail}). Re-plan with factory plan ${ticket}.`,
      where: 'ticket.json',
      next: `Re-plan with factory plan ${ticket}.`,
      nextCommand: `factory plan ${ticket}`,
      exitCode: 2,
    });
  }
}

/** The approval, ticket and preflight gates of an `awaiting_approval` run, then one builder step. */
async function buildApproved(options: EnterTicketOptions, found: FoundRun, reader: EventLogReadOnly) {
  const { env, deps, checkout, repo, ticket, packageVersion } = options;
  const { runId, flow } = found;
  const log = openEventLog({ env, deps, factoryVersion: packageVersion });
  try {
    assertApprovalCurrent({ env, reader, repo, ticket, runId });
    await assertTicketCurrent(options, log, runId);
    // The run is not in `preflight`, so a failure is recorded and thrown but the status stays `awaiting_approval`.
    await preflight({
      env,
      repoPath: checkout,
      deps,
      probe: options.probe,
      loadCatalog: options.loadCatalog,
      run: { context: { env, deps, log, reader }, runId },
    });
    return await runBuild({
      env,
      deps,
      log,
      reader,
      repo,
      ticket,
      runId,
      flow,
      checkout,
      codeHost: options.codeHost,
      config: options.config,
      runtime: options.runtime,
      model: options.model,
      writeScope: options.writeScope,
      cost: options.cost,
      installRun: options.installRun ?? runShellCommand,
      gateRun: options.gateRun ?? createGateCommandRunner(deps),
    });
  } finally {
    log.close();
  }
}

/**
 * The one entry for a ticket. `plan` always plans. `run` plans when there is no run (or the last one is `refused`,
 * `breach` or `abandoned`), builds an `awaiting_approval` run once its approval, ticket and preflight gates pass, names the
 * draft PR of a `passed` run, and sends any other open run to `factory resume`.
 */
export async function enterTicket(options: EnterTicketOptions) {
  const { env, repo, ticket } = options;
  if (options.command === 'plan' || !existsSync(resolveFactoryPaths(env).dbPath)) return planTicket(options);

  // A read-only open does not migrate, so the writer opens first.
  const migrating = openEventLog({ env, deps: options.deps, factoryVersion: options.packageVersion });
  const warnings = migrating.upgradeWarnings;
  migrating.close();
  const reader = openEventLogReadOnly({ env });
  try {
    const found = findLatestRun(reader, repo, ticket);
    if (found === undefined || found.status === 'refused' || found.status === 'breach' || found.status === 'abandoned') {
      const planned = await planTicket(options);
      return { ...planned, message: prependUpgradeWarnings(warnings, planned.message) };
    }
    const { runId, status } = found;
    if (status === 'passed') {
      throw refused({
        code: 'run_passed',
        message: `Run ${runId} of ${ticket} already passed. ${draftPrText(reader, runId)}`,
        where: `runs.status (${runId})`,
        next: 'The draft pull request is already recorded. This command does not start another run.',
      });
    }
    if (status !== 'awaiting_approval') {
      throw refused({
        code: 'run_active',
        message: `Run ${runId} of ${ticket} is ${status}. Resume it with factory resume ${ticket}.`,
        where: `runs.status (${runId})`,
        next: `Resume the run with \`factory resume ${ticket}\`.`,
        nextCommand: `factory resume ${ticket}`,
      });
    }
    const built = await buildApproved(options, found, reader);
    return { ...built, message: prependUpgradeWarnings(warnings, built.message) };
  } finally {
    reader.close();
  }
}
