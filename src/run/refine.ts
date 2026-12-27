import { EXIT_CODES } from '../cli/exit-codes.js';
import type { ticketEnterOptions } from '../cli/plan.js';
import { plannerBindings, plannerModel } from '../cli/planner-setup.js';
import { FACTORY_INIT_COMMAND } from '../config/init-next.js';
import { openBudget } from '../cost/budget.js';
import { prependUpgradeWarnings } from '../event-log/open.js';
import { FactoryError, internal, refused } from '../platform/errors.js';
import { writeContextPack } from '../plan/context-pack.js';
import { preflight } from '../preflight/preflight.js';
import { GRILL_OUTPUT_SCHEMA, grillPrompt, parseGrill, renderDecisions, renderQuestions, renderRefinedAcs, type Grill } from '../refine/grill.js';
import { route } from '../router/route.js';
import { createRunFolder } from '../run-folder/create.js';
import { writeSecureFile } from '../run-folder/files.js';
import { openRunFolder } from '../run-folder/folder.js';
import { intakeTicket } from '../run-folder/intake.js';
import { refusalSuffix, runSteps } from '../run-state/step-runner.js';
import { stop, type Run } from '../session/run.js';
import { openSession, type Session } from '../session/session.js';
import type { StepResult, WorkerRuntime } from '../worker-runtime/types.js';
import { runGit } from '../worktree/git.js';
import { openWorktree } from '../worktree/handle.js';
import { replyValue } from './reviewing.js';

type RefineOptions = Omit<ReturnType<typeof ticketEnterOptions>, 'command'>;

const STEP = 'grill';

/** The runtime, except that a finished reply is read as a grill before the step runner sees it. */
function grillingRuntime(runtime: WorkerRuntime, stored: Grill[]): WorkerRuntime {
  const judge = (result: StepResult): StepResult => {
    if (result.exitReason !== 'ok') return result;
    const parsed = parseGrill(replyValue(result));
    if (!parsed.ok) return { ...result, exitReason: 'malformed', parseError: parsed.parseError };
    stored.push(parsed.grill);
    return result;
  };
  return {
    id: runtime.id,
    capabilities: () => runtime.capabilities(),
    detectVersion: () => runtime.detectVersion(),
    start: (request) => {
      const running = runtime.start(request);
      return { events: running.events, result: running.result.then(judge), kill: () => running.kill() };
    },
  };
}

/** Flow C `grilling`: one read-only step on the base commit. The model replies with JSON and writes no file. */
async function runGrill(run: Run, options: RefineOptions, input: { worktree: string; packPath: string; model: string }): Promise<Grill> {
  const { env, deps, log, reader } = run.context;
  const { config, ticket } = options;
  const bindings = plannerBindings({
    env,
    deps,
    config,
    flow: run.flow,
    log,
    runtime: options.runtime,
    writeScope: options.writeScope,
    cost: options.cost,
  });
  const stored: Grill[] = [];
  const outcome = await runSteps({
    run,
    runtime: grillingRuntime(bindings.runtime, stored),
    phase: 'grilling',
    cwd: input.worktree,
    // Everything is protected: this step writes nothing, not even the plan.md the planner may write elsewhere.
    writeScope: { ...bindings.writeScope, config: { ...bindings.writeScope.config, protected_globs: ['**'] } },
    budget: openBudget(run, bindings.cost),
    steps: [{ stepId: STEP, role: 'planner', model: input.model, prompt: grillPrompt(input.packPath), readOnly: true, outputSchema: GRILL_OUTPUT_SCHEMA }],
  });
  if (outcome.status !== 'grilling') {
    const breach = outcome.status === 'breach';
    throw new FactoryError({
      code: breach ? 'refine_breach' : 'refine_stopped',
      message: `The ${STEP} step for ${ticket} stopped as ${outcome.status}.${refusalSuffix(reader, run.runId)}`,
      where: STEP,
      next: breach
        ? `Read factory status ${ticket}, then run factory refine ${ticket} again.`
        : `Abandon it with factory abandon ${ticket}, then run factory refine ${ticket} again.`,
      nextCommand: breach ? `factory status ${ticket}` : `factory abandon ${ticket}`,
      exitCode: breach ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
    });
  }
  const grill = stored[0];
  if (grill === undefined) {
    throw internal({
      code: 'internal_error',
      message: `The ${STEP} step for ${ticket} finished without a reply.`,
      where: STEP,
      next: `Check the run with \`factory status ${ticket}\`.`,
    });
  }
  return grill;
}

async function refine(options: RefineOptions, session: Session) {
  const { env, deps, checkout, repo, config, ticket, packageVersion } = options;
  const model = plannerModel({ config, model: options.model });
  const head = runGit(env, checkout, ['rev-parse', 'HEAD'], { profile: 'user' });
  if (!head.ok) {
    throw refused({
      code: 'checkout_invalid',
      message: `git could not read HEAD of ${checkout}: ${head.stderr}`,
      where: checkout,
      next: 'Make a commit in the work repo, then run `factory refine` again.',
    });
  }
  const baseCommit = head.stdout;

  const fetched = await options.source.fetchTicket(ticket);
  const routed = route(fetched, config.risk_tiers);
  // Refused before a run starts, so a ticket that is ready to plan keeps its one active slot free.
  if (routed.rule === 'risk_tiers_missing') {
    throw refused({ code: 'route_refused', message: routed.reason, where: 'routing', next: routed.next, nextCommand: FACTORY_INIT_COMMAND });
  }
  if (routed.flow !== 'C') {
    throw refused({
      code: 'refine_not_needed',
      message: `${ticket} does not need refinement. It is routed as flow ${routed.flow}.`,
      where: 'routing',
      next: `Run factory plan ${ticket}, or label the ticket refinement to refine it anyway.`,
      nextCommand: `factory plan ${ticket}`,
    });
  }

  const run = session.startRun(
    { repo, ticket, flow: 'C', tier: routed.tier, base_commit: baseCommit, config_hash: options.configHash, factory_version: packageVersion },
    { caps: config.caps },
  );
  const { runId, context } = run;
  const folder = openRunFolder(env, { repo, ticket }).run(runId);
  let worktree: string;
  let packPath: string;
  try {
    session.log.appendEvent({
      run_id: runId,
      type: 'route',
      payload: {
        flow: 'C',
        tier: routed.tier,
        size: routed.size,
        clarity: routed.clarity,
        ui_involvement: routed.uiInvolvement,
        contract_need: routed.contractNeed,
        rule: routed.rule,
        decision: routed.decision,
        reason: routed.reason,
        next: 'Question the ticket.',
        paths: routed.paths,
      },
    });
    await preflight({ env, repoPath: checkout, deps, probe: options.probe, loadCatalog: options.loadCatalog, run: { context, runId } });
    run.transition('routing');
    run.transition('context');
    createRunFolder({ env, repo, ticket, workRepoPath: checkout });
    folder.create();
    // Intake fetches again; this returns the ticket already read, so the source is read once.
    await intakeTicket({ env, repo, ticket, runId, source: { fetchTicket: () => Promise.resolve(fetched) } });
    packPath = writeContextPack({
      env,
      repo,
      ticket,
      runId,
      fetched,
      flow: 'C',
      tier: routed.tier,
      baseCommit,
      gates: config.gates,
      gatesCwd: config.gates_cwd,
      protectedGlobs: config.protected_globs,
      forbiddenGlobs: config.forbidden_globs,
    }).path;
    worktree = openWorktree({ env, deps, log: session.log, reader: session.reader, config }, { repo, ticket, runId }).create({
      repoPath: checkout,
      baseCommit,
    }).path;
  } catch (error) {
    // Preflight may already have stopped the run.
    if (['preflight', 'routing', 'context'].includes(run.status())) {
      stop(run, 'refused', { next: error instanceof FactoryError ? error.next : `Run factory refine ${ticket} again.` });
    }
    throw error;
  }

  const grill = await runGrill(run, options, { worktree, packPath, model });
  writeSecureFile(folder.decisions.path, renderDecisions(ticket, grill));
  writeSecureFile(folder.refinedAcs.path, renderRefinedAcs(ticket, grill));
  writeSecureFile(folder.questions.path, renderQuestions(ticket, grill));
  // shortcut: the run stops here for a person, move it to `mockup` when the FigCraft step exists (FAC-257).
  const next = `Read ${folder.questions.path}. The mockup step is not built yet, so end this run with factory abandon ${ticket}.`;
  stop(run, 'needs_human', { next });

  return {
    message: `Refined ${ticket} (run ${runId}): ${grill.answers.length} answered from the repo, ${grill.defaults.length} You Decide, ${grill.questions.length} open. Nothing was written to the ticket. ${next}`,
    data: {
      run_id: runId,
      ticket,
      repo,
      status: run.status(),
      run_folder: folder.path,
      decisions: folder.decisions.path,
      refined_acs: folder.refinedAcs.path,
      questions: folder.questions.path,
      open_questions: grill.questions.length,
    },
  };
}

/** `factory refine <ticket>`: starts flow C, questions the ticket once and writes the result to the run folder only. */
export async function enterRefine(options: RefineOptions) {
  const session = openSession({ env: options.env, deps: options.deps, factoryVersion: options.packageVersion, create: true });
  try {
    const result = await refine(options, session);
    return { ...result, message: prependUpgradeWarnings(session.log.upgradeWarnings, result.message) };
  } finally {
    session.close();
  }
}
