import type { ticketEnterOptions } from '../cli/plan.js';
import { plannerBindings, plannerModel } from '../cli/planner-setup.js';
import { FACTORY_INIT_COMMAND } from '../config/init-next.js';
import type { Config } from '../config/schema.js';
import { openBudget } from '../cost/budget.js';
import { prependUpgradeWarnings } from '../event-log/open.js';
import { isPhase } from '../event-log/schema.js';
import { stepName } from '../event-log/step-id.js';
import { FactoryError, refused } from '../platform/errors.js';
import type { JsonValue } from '../platform/json.js';
import { copyReferences, type Reference } from '../refine/references.js';
import { GRILL_OUTPUT_SCHEMA, grillPrompt, parseGrill, renderDecisions, renderQuestions, renderRefinedAcs, type Grill } from '../refine/grill.js';
import { badCitations, missingUiStates } from '../refine/verify.js';
import { route } from '../router/route.js';
import { writeSecureFile } from '../run-folder/files.js';
import { openRunFolder, type RunScopedFolder } from '../run-folder/folder.js';
import { pauseNext } from '../run-state/pre-approval-next.js';
import { runSteps } from '../run-state/step-runner.js';
import { advanceRunTo, stop, type Run } from '../session/run.js';
import { openSession, type Session } from '../session/session.js';
import { runGit } from '../worktree/git.js';
import { checkedRuntime, stepReply, type ReplyRead } from './checked-step.js';
import { runMockup, type MockupInput, type MockupResult } from './mockup.js';
import { openRunIntake } from './run-intake.js';

type RefineOptions = Omit<ReturnType<typeof ticketEnterOptions>, 'command'> & { references: readonly Reference[] };

/** The one approver, the same as for a plan. */
const APPROVER = 'user';

export interface RefinePassInput {
  config: Config;
  model: string;
  bindings: MockupInput['bindings'];
  worktree: string;
  packPath: string;
  references: readonly string[];
  /** Set for a revision a person asked for. The run is then in `changes_requested`. */
  revision?: { feedback: string; resolveComments: readonly number[]; hadMockup: boolean };
}

/** The grill step: read-only, on the base commit. The model replies with JSON and writes no file. */
async function runGrill(run: Run, input: RefinePassInput, folder: RunScopedFolder): Promise<Grill> {
  const { reader } = run.context;
  const { bindings, revision } = input;
  const phase = revision === undefined ? 'grilling' : 'changes_requested';
  const number = 1 + reader.query("SELECT 1 FROM events WHERE run_id = ? AND type = 'mockup_pause'", run.runId).length;
  const stepId = stepName('grill', number);
  const files = [folder.decisions.path, folder.refinedAcs.path, folder.questions.path];
  const prompt = grillPrompt(input.packPath, revision === undefined ? undefined : { files, feedback: revision.feedback });
  const stored: Grill[] = [];
  const { env } = run.context;
  let unverified: string | undefined;
  /** The reply as a grill that passes the verifier. A failure goes back to the model once. */
  const read = (value: JsonValue | undefined): ReplyRead<Grill> => {
    unverified = undefined;
    const parsed = parseGrill(value);
    if (!parsed.ok) return parsed;
    const { grill } = parsed;
    const bad = badCitations(env, input.worktree, run.baseCommit(), grill);
    const missing = grill.ui || revision?.hadMockup === true ? missingUiStates(grill) : [];
    const problems = [
      ...(bad.length === 0 ? [] : [`bad citations in decisions.md: ${bad.join(', ')}`]),
      ...(missing.length === 0 ? [] : [`no acceptance criterion in refined-acs.md covers these UI states: ${missing.join(', ')}`]),
    ];
    if (problems.length === 0) return { ok: true, value: grill };
    unverified = problems.join('; ');
    return { ok: false, parseError: unverified };
  };
  const outcome = await runSteps({
    run,
    runtime: checkedRuntime(bindings.runtime, read, stored),
    phase,
    cwd: input.worktree,
    // Everything is protected: this step writes nothing, not even the plan.md the planner may write elsewhere.
    writeScope: { ...bindings.writeScope, config: { ...bindings.writeScope.config, protected_globs: ['**'] } },
    budget: openBudget(run, bindings.cost),
    // A retried revision has no stored reply, so the step runs again.
    rerun: [stepId],
    steps: [{ stepId, role: 'planner', model: input.model, prompt, readOnly: true, outputSchema: GRILL_OUTPUT_SCHEMA }],
  });
  try {
    return stepReply({ run, outcome, stored, phase, stepId });
  } catch (error) {
    // A step that stopped for another reason keeps its own refusal.
    if (!(error instanceof FactoryError) || outcome.status !== 'needs_human' || unverified === undefined) throw error;
    const { where, next, nextCommand, exitCode } = error;
    throw new FactoryError({ code: 'refine_unverified', message: `${error.message} The verifier found ${unverified}.`, where, next, nextCommand, exitCode });
  }
}

/**
 * One pass of flow C: question the ticket, write its files, draw the mockup of a ticket with UI, then pause the run in
 * `awaiting_mockup_approval`. The pause is only rows in the event log: no process, timer or token is used while it waits.
 */
export async function refinePass(run: Run, input: RefinePassInput) {
  const { env, log } = run.context;
  const { runId, repo, ticket } = run;
  const { config, revision } = input;
  const folder = openRunFolder(env, { repo, ticket }).run(runId);
  const grill = await runGrill(run, input, folder);
  writeSecureFile(folder.grill.path, `${JSON.stringify(grill, null, 2)}\n`);
  writeSecureFile(folder.decisions.path, renderDecisions(ticket, grill));
  writeSecureFile(folder.refinedAcs.path, renderRefinedAcs(ticket, grill));
  writeSecureFile(folder.questions.path, renderQuestions(ticket, grill));
  let mockup: MockupResult | undefined;
  // The model that read the ticket and the code decides, because a vague ticket rarely names a UI file.
  if (grill.ui || revision?.hadMockup === true) {
    mockup = await runMockup(run, {
      phase: revision === undefined ? 'mockup' : 'changes_requested',
      bindings: input.bindings,
      worktree: input.worktree,
      packPath: input.packPath,
      model: input.model,
      command: config.figcraft?.command,
      references: input.references,
      extra: revision === undefined ? undefined : `A person reviewed the last version and asks for these changes:\n${revision.feedback}`,
      resolveComments: revision?.resolveComments,
    });
  }

  log.appendEvent({
    run_id: runId,
    type: 'mockup_pause',
    payload: {
      approver: APPROVER,
      questions: grill.questions,
      mockup:
        mockup === undefined
          ? null
          : {
              version_id: mockup.versionId,
              version_name: mockup.versionName,
              file: mockup.file,
              frame_ids: mockup.frameIds,
              pngs: mockup.pngs,
            },
    },
  });
  if (revision === undefined) advanceRunTo(run, 'awaiting_mockup_approval');
  else run.transition('awaiting_mockup_approval');

  const open = grill.questions.length;
  const next = `Read ${folder.questions.path}${mockup === undefined ? '' : ` and the mockup ${mockup.pngs.join(', ')}`}. ${pauseNext(ticket)}${open === 0 ? '' : ' Approving accepts the recommended answers.'}`;
  const result = {
    message: `${revision === undefined ? 'Refined' : 'Revised'} ${ticket} (run ${runId}): ${grill.answers.length} answered from the repo, ${grill.defaults.length} You Decide, ${open} open. ${mockup === undefined ? 'No UI, so no mockup.' : `Mockup ${mockup.versionName} exported.`} Nothing was written to the ticket. ${next}`,
    data: {
      run_id: runId,
      ticket,
      repo,
      status: run.status(),
      run_folder: folder.path,
      decisions: folder.decisions.path,
      refined_acs: folder.refinedAcs.path,
      questions: folder.questions.path,
      open_questions: open,
      mockup:
        mockup === undefined
          ? null
          : { version_id: mockup.versionId, version_name: mockup.versionName, file: mockup.file, pngs: mockup.pngs },
    },
  };
  return open === 0 ? { ...result, nextCommand: `factory resume ${ticket} --approve` } : result;
}

async function refine(options: RefineOptions, session: Session) {
  const { env, deps, checkout, config, ticket } = options;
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

  const { run, folder, prepare } = await openRunIntake(session, options, {
    key: ticket,
    flow: 'C',
    tier: routed.tier,
    baseCommit,
    command: `factory refine ${ticket}`,
    route: { ...routed, next: 'Question the ticket.' },
  });
  const { worktree, before: pack } = await prepare({
    ticket,
    fetched,
    contextPhase: true,
    beforeWorktree: (writePack) => writePack({ fetched, protectedGlobs: config.protected_globs }),
  });

  const bindings = plannerBindings({
    env,
    deps,
    config,
    flow: run.flow,
    log: session.log,
    runtime: options.runtime,
    writeScope: options.writeScope,
    cost: options.cost,
  });
  try {
    const references = copyReferences(folder.figcraft.refsDir, options.references);
    return await refinePass(run, { config, model, bindings, worktree: worktree.path, packPath: pack.path, references });
  } catch (error) {
    // A step that stopped has already stopped the run.
    if (isPhase(run.status())) {
      stop(run, 'needs_human', { next: error instanceof FactoryError ? error.next : `Run factory refine ${ticket} again.` });
    }
    throw error;
  }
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
