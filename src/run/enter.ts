import type { RepoName } from '../cli/checkout.js';
import { EXIT_CODES } from '../cli/exit-codes.js';
import type { PlanCommandOptions } from '../cli/plan.js';
import { plannerBindings, plannerModel } from '../cli/planner-setup.js';
import { FACTORY_INIT_COMMAND } from '../config/init-next.js';
import type { GateRunner } from '../gates/gate.js';
import type { Config } from '../config/schema.js';
import { openBudget } from '../cost/budget.js';
import type { CostOptions } from '../cost/types.js';
import { prependUpgradeWarnings, type EventLog, type EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError, refused } from '../platform/errors.js';
import type { TicketKey } from '../platform/ticket-key.js';
import { jsonText } from '../platform/json.js';
import { writeContextPack } from '../plan/context-pack.js';
import { MANIFEST_GLOBS } from '../plan/contract.js';
import { preflight } from '../preflight/preflight.js';
import type { ModelCatalogLoader } from '../preflight/models.js';
import type { CodeHost } from '../ports/code-host.js';
import { createGateCommandRunner, runShellCommand } from '../ports/shell-command.js';
import type { TicketSource } from '../ports/ticket-source.js';
import { createUiPorts, type UiPorts } from '../ports/ui-browser.js';
import { route } from '../router/route.js';
import { createRunFolder } from '../run-folder/create.js';
import type { EvidenceInput } from '../run-folder/evidence-input.js';
import {
  assertTicketUnchanged,
  changedTicketFields,
  evidenceChanged,
  intakeTicket,
  mockupChanged,
  readTicketSnapshot,
} from '../run-folder/intake.js';
import type { MockupInput } from '../run-folder/mockup-input.js';
import { openRunFolder } from '../run-folder/folder.js';
import { openPlanApproval } from '../run-state/approval.js';
import { runPlan } from '../run-state/plan.js';
import { abandonThenPlan, recoveryOf } from '../run-state/pre-approval-next.js';
import { refusalSuffix } from '../run-state/step-runner.js';
import { transition } from '../run-state/transition.js';
import { stop, type Run } from '../session/run.js';
import { openSession, type Session } from '../session/session.js';
import { runGit } from '../worktree/git.js';
import { openWorktree } from '../worktree/handle.js';
import type { CommandRunner } from '../worktree/install.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import type { EnvironmentProbe } from '../cli/version-check.js';
import { runBuild } from './build.js';
import { readHandoff } from './handoff.js';

interface EnterTicketOptions {
  command: 'plan' | 'run';
  env: NodeJS.ProcessEnv;
  deps: Deps;
  checkout: string;
  repo: RepoName;
  config: Config;
  configHash: string;
  ticket: TicketKey;
  /** The `--evidence` file. A plan stores it, and a build compares it with the stored one. */
  evidence?: EvidenceInput | undefined;
  /** The `--mockup` file. Same life as `evidence`. */
  mockup?: MockupInput | undefined;
  packageVersion: string;
  source: TicketSource;
  runtime?: PlanCommandOptions['runtime'];
  model?: string;
  probe: EnvironmentProbe;
  loadCatalog: ModelCatalogLoader;
  writeScope?: WriteScopeOptions;
  installRun?: CommandRunner;
  gateRun?: GateRunner;
  ui?: UiPorts | undefined;
  /** Injected override plannerBindings already takes; openBudget runs inside loadApproved / planTicket. */
  cost?: CostOptions;
  codeHost: CodeHost;
}

/** The planning sequence of `factory plan`, and of `factory run` when there is no run to continue. */
async function planTicket(options: EnterTicketOptions, session: Session) {
  const { env, deps, checkout, repo, config, ticket, evidence, packageVersion, source } = options;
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
  // Before anything is written: a refused handoff starts no run.
  const handoff = readHandoff({ env, repo, ticket, reader: session.reader, fetched });
  // The refined criteria replace the ticket's for routing and the pack. `ticket.json` keeps the ticket as it was read.
  const planned = handoff === undefined ? fetched : { ...fetched, acceptanceCriteria: handoff.acceptanceCriteria };
  const routed = route(planned, config.risk_tiers, {
    evidence: evidence !== undefined,
    mockup: options.mockup !== undefined,
    refined: handoff !== undefined,
  });
  // This command builds, so a ticket that still needs flow C stops here (C -> D -> B -> A/E).
  const result =
    routed.flow === 'C' && routed.decision === 'accept'
      ? { ...routed, decision: 'refused' as const, reason: `${ticket} needs an approved Flow C run before it is built. ${routed.reason}` }
      : routed;
  // The route row needs the run id, so these times are taken around route() and written once that id exists.
  const routeEndedAt = deps.toIso(deps.now());

  if (evidence !== undefined && result.decision === 'accept' && result.flow !== 'E') {
    throw refused({
      code: 'evidence_not_bug',
      message: `${ticket} is routed as flow ${result.flow}. Only a bug (flow E) takes --evidence.`,
      where: '--evidence',
      next: `Label ${ticket} as bug, or run factory plan ${ticket} without --evidence.`,
    });
  }

  const log = session.log;
  const reader = session.reader;
  const run = session.startRun(
    {
      repo,
      ticket,
      flow: result.flow,
      tier: result.tier,
      base_commit: baseCommit,
      config_hash: options.configHash,
      factory_version: packageVersion,
    },
    // Only A, C, E, F and H have caps; for the other flows `flowCaps` would throw `unknown_flow`.
    Object.hasOwn(config.caps, result.flow) ? { caps: config.caps } : {},
  );
  const runId = run.runId;
  const context = run.context;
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
    openRunFolder(env, { repo, ticket }).run(runId).create();
    // Intake fetches again; this returns the ticket already read, so the source is read once.
    await intakeTicket({
      env,
      repo,
      ticket,
      runId,
      source: { fetchTicket: () => Promise.resolve(fetched) },
      evidence,
      mockup: options.mockup,
      viewports: config.ui?.viewports,
    });
    pack = writeContextPack({
      env,
      repo,
      ticket,
      runId,
      fetched: planned,
      refinement: handoff?.refinement,
      // No path in the ticket put it at T1, so the plan's paths decide. Flow H without a path is T0 and may name its manifests.
      riskTiers: handoff !== undefined && result.paths.length === 0 && result.flow !== 'H' ? config.risk_tiers : undefined,
      flow: result.flow,
      tier: result.tier,
      baseCommit,
      gates: config.gates,
      gatesCwd: config.gates_cwd,
      protectedGlobs: evidence === undefined ? config.protected_globs : [...config.protected_globs, ...MANIFEST_GLOBS],
      forbiddenGlobs: config.forbidden_globs,
    });
  }
  transition(context, runId, 'routing');
  if (result.decision !== 'accept') {
    const status = result.decision;
    stop(run, status, { next: result.next });
    type RouteStop = { code: string; message: string; where: string; next: string; nextCommand?: string };
    const routeStop: RouteStop = {
      code: status === 'refused' ? 'route_refused' : result.rule.startsWith('deployed-only:') ? 'route_deployed_only' : 'route_questions',
      message: result.reason,
      where: 'routing',
      next: result.next,
    };
    if (result.flow === 'C') routeStop.nextCommand = `factory refine ${ticket}`;
    if (result.rule === 'risk_tiers_missing') routeStop.nextCommand = FACTORY_INIT_COMMAND;
    throw status === 'refused' ? refused(routeStop) : new FactoryError({ ...routeStop, exitCode: EXIT_CODES.needsAttention });
  }
  let worktree: string;
  try {
    worktree = openWorktree({ env, deps, log, reader, config }, { repo, ticket, runId }).create({
      repoPath: checkout,
      baseCommit,
    }).path;
  } catch (error) {
    const next = error instanceof FactoryError ? error.next : `Run factory plan ${ticket} again.`;
    stop(run, 'refused', { next });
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
  const outcome = await runPlan(run, {
    runtime: bindings.runtime,
    worktree,
    model,
    writeScope: bindings.writeScope,
    packPath: pack.path,
    criteria: pack.criteria,
    protectedGlobs: config.protected_globs,
    riskTiers: config.risk_tiers,
    budget: openBudget(run, bindings.cost),
  });

  if (outcome.error !== undefined) {
    throw new FactoryError({
      code: 'plan_invalid',
      message: outcome.error,
      where: 'plan.md',
      next: `Read the error, then ${abandonThenPlan(ticket).next}`,
      exitCode: EXIT_CODES.needsAttention,
    });
  }
  if (outcome.status !== 'awaiting_approval') {
    throw new FactoryError({
      code: outcome.status === 'breach' ? 'plan_breach' : 'plan_stopped',
      message: `The plan step for ${ticket} stopped as ${outcome.status}.${refusalSuffix(reader, runId)}`,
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
      run_folder: openRunFolder(env, { repo, ticket }).path,
      approvable: questions.length === 0,
      open_questions: questions,
    },
  };
  if (outcome.nextCommand !== undefined) return { ...commandResult, nextCommand: outcome.nextCommand };
  return commandResult;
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
  const snapshot = readTicketSnapshot({ env, repo, ticket, runId });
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
  const files = [
    ...(evidenceChanged({ env, repo, ticket, runId }, snapshot.evidence, options.evidence) ? ['evidence'] : []),
    ...(mockupChanged({ env, repo, ticket, runId }, snapshot.mockup, options.mockup) ? ['mockup'] : []),
  ];
  let digestDiffers = false;
  try {
    assertTicketUnchanged({ hash: { digest: snapshot.hash.digest } }, fresh);
  } catch (error) {
    if (!(error instanceof FactoryError) || error.code !== 'ticket_changed') throw error;
    digestDiffers = true;
  }
  if (!digestDiffers && files.length === 0) return;
  const changed = [...changedTicketFields(snapshot.ticket, fresh), ...files];
  // No counted field differs, so the stored digest itself does not match the stored fields.
  const detail = changed.length === 0 ? 'the stored digest does not match its stored fields' : changed.join(', ');
  log.appendEvent({ run_id: runId, type: 'ticket_check', payload: { ok: false, changed } });
  // With a file there is no ready command: `factory plan <ticket>` alone would plan without it.
  const flags = [
    ...(snapshot.evidence !== undefined || options.evidence !== undefined ? ['--evidence <file>'] : []),
    ...(snapshot.mockup !== undefined || options.mockup !== undefined ? ['--mockup <file>'] : []),
  ];
  const next = `Re-plan with factory plan ${ticket}${flags.length === 0 ? '' : ` --replace ${flags.join(' ')}`}.`;
  throw new FactoryError({
    code: 'ticket_changed',
    message: `Ticket changed since the snapshot (${detail}). ${next}`,
    where: 'ticket.json',
    next,
    nextCommand: flags.length > 0 ? undefined : `factory plan ${ticket}`,
    exitCode: 2,
  });
}

/** The approval, ticket and preflight gates of an `awaiting_approval` run, then one builder step. */
async function buildApproved(options: EnterTicketOptions, run: Run) {
  const { env, deps, checkout } = options;
  const { runId, context } = run;
  const { log } = context;
  openPlanApproval(run).assertCurrent();
  await assertTicketCurrent(options, log, runId);
  // The run is not in `preflight`, so a failure is recorded and thrown but the status stays `awaiting_approval`.
  await preflight({
    env,
    repoPath: checkout,
    deps,
    probe: options.probe,
    loadCatalog: options.loadCatalog,
    run: { context, runId },
  });
  return await runBuild(run, {
    checkout,
    codeHost: options.codeHost,
    config: options.config,
    runtime: options.runtime,
    model: options.model,
    writeScope: options.writeScope,
    cost: options.cost,
    installRun: options.installRun ?? runShellCommand,
    gateRun: options.gateRun ?? createGateCommandRunner(deps),
    ui: options.ui ?? createUiPorts(env, deps),
  });
}

/**
 * The one entry for a ticket. `plan` always plans. `run` plans when there is no run (or the last one is `refused`,
 * `breach`, `abandoned` or an `approved` flow C run), builds an `awaiting_approval` run once its approval, ticket and preflight gates pass, names the
 * draft PR of a `passed` run, and sends any other open run to `factory resume`.
 */
export async function enterTicket(options: EnterTicketOptions) {
  const { repo, ticket } = options;
  const session = openSession({
    env: options.env,
    deps: options.deps,
    factoryVersion: options.packageVersion,
    create: true,
  });
  try {
    const warnings = session.log.upgradeWarnings;
    if (options.command === 'plan') {
      const planned = await planTicket(options, session);
      return { ...planned, message: prependUpgradeWarnings(warnings, planned.message) };
    }
    const found = session.findRun({ repo, ticket, which: 'latest' });
    const status = found?.status();
    if (found === undefined || status === 'refused' || status === 'breach' || status === 'abandoned' || status === 'approved') {
      const planned = await planTicket(options, session);
      return { ...planned, message: prependUpgradeWarnings(warnings, planned.message) };
    }
    const { runId } = found;
    if (status === 'passed') {
      throw refused({
        code: 'run_passed',
        message: `Run ${runId} of ${ticket} already passed. ${draftPrText(session.reader, runId)}`,
        where: `runs.status (${runId})`,
        next: 'The draft pull request is already recorded. This command does not start another run.',
      });
    }
    if (status !== 'awaiting_approval') {
      const recovery = recoveryOf({
        env: options.env,
        reader: session.reader,
        runId,
        repo,
        ticket,
        status: status ?? '',
      });
      if (recovery.abandon) {
        const next = abandonThenPlan(ticket);
        throw refused({
          code: 'run_active',
          message: `Run ${runId} of ${ticket} is ${status}. ${next.next}`,
          where: `runs.status (${runId})`,
          next: next.next,
          nextCommand: next.nextCommand,
        });
      }
      const resume = recovery.fac101 ? `factory resume ${ticket} --minutes +15` : `factory resume ${ticket}`;
      throw refused({
        code: 'run_active',
        message: `Run ${runId} of ${ticket} is ${status}. Resume it with ${resume}.`,
        where: `runs.status (${runId})`,
        next: `Resume the run with \`${resume}\`.`,
        nextCommand: resume,
      });
    }
    const built = await buildApproved(options, found);
    return { ...built, message: prependUpgradeWarnings(warnings, built.message) };
  } finally {
    session.close();
  }
}
