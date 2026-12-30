import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { plannerBindings, plannerModel } from '../cli/planner-setup.js';
import type { Config } from '../config/schema.js';
import { capFlag, openBudget } from '../cost/budget.js';
import type { CostOptions } from '../cost/types.js';
import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload, type EventPayload } from '../event-log/payloads.js';
import { stopRunProcesses } from '../kill/kill-run.js';
import { FactoryError, refused } from '../platform/errors.js';
import { connectFigcraft, type FigcraftClient } from '../ports/figcraft.js';
import type { ProcessTable } from '../ports/process-table.js';
import type { Spawner } from '../ports/spawner.js';
import { openRunFolder } from '../run-folder/folder.js';
import { claimRun } from '../run-state/claim.js';
import { phaseToResume } from '../run-state/transition.js';
import { stop, type Run } from '../session/run.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import { requireWorktree } from '../worktree/handle.js';
import { stopOnInterruptedBreach } from './interrupted-step.js';
import { openMockup } from './mockup.js';
import { refinePass } from './refine.js';

type Pause = EventPayload<'mockup_pause'>;

/** What the run last paused with, or undefined when it never paused. */
export function latestPause(reader: EventLogReadOnly, runId: string): Pause | undefined {
  const row = reader.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'mockup_pause' ORDER BY id DESC LIMIT 1", runId)[0];
  return row === undefined ? undefined : readPayload(row, 'mockup_pause');
}

function notWaiting(run: Run): FactoryError {
  const { runId, ticket } = run;
  return refused({
    code: 'not_awaiting_mockup_approval',
    message: `Run ${runId} of ${ticket} is ${run.status()}, not awaiting_mockup_approval. Nothing was changed.`,
    where: `runs.status (${runId})`,
    next: `Check the run with \`factory status ${ticket}\`.`,
    nextCommand: `factory status ${ticket}`,
  });
}

async function withFigcraft<T>(run: Run, config: Config, body: (figcraft: FigcraftClient) => Promise<T>): Promise<T> {
  const { env, deps } = run.context;
  const root = openRunFolder(env, run).run(run.runId).path;
  const figcraft = await connectFigcraft({ command: config.figcraft?.command ?? 'figcraft-cli', root, env, deps });
  try {
    return await body(figcraft);
  } finally {
    figcraft.close();
  }
}

/** Marks the exported frames ready for development, records the approval and ends the run as `approved`. */
export async function approveMockup(run: Run, input: { config: Config; client: string }) {
  const pause = latestPause(run.context.reader, run.runId);
  if (run.status() !== 'awaiting_mockup_approval' || pause === undefined) throw notWaiting(run);
  const { runId, repo, ticket, context } = run;
  const { mockup, approver } = pause;
  const { client } = input;
  if (mockup !== null) {
    // Before the approval is recorded: when FigCraft fails, the run still waits and the command can be repeated.
    await withFigcraft(run, input.config, async (figcraft) => {
      await openMockup(figcraft, mockup.file);
      await figcraft.callTool('set_properties', { ids: mockup.frame_ids, props: { devStatus: 'readyForDev' } });
      await figcraft.callTool('save_file', { path: mockup.file });
    });
  }
  const versionId = mockup?.version_id ?? null;
  context.log.appendEvent({ run_id: runId, type: 'mockup_approved', payload: { version_id: versionId, approver, client } });
  run.transition('approved');
  return {
    message: `Approved ${ticket} (run ${runId})${mockup === null ? ' without a mockup' : ` with mockup ${mockup.version_name}`}. Approver ${approver}, client ${client}. Nothing was written to the ticket.`,
    data: { run_id: runId, ticket, repo, status: run.status(), version_id: versionId, pngs: mockup?.pngs ?? [], approver, client },
    nextCommand: `factory plan ${ticket}`,
  };
}

/** The answer of `comment.list` in figcraft-cli 0.21.0. */
const threadsSchema = z.object({ comments: z.array(z.looseObject({ id: z.number() })) });

/** The open comment threads of the file. An answer of another shape throws: it must not read as "no comments". */
async function openThreads(run: Run, config: Config, file: string) {
  const answer = await withFigcraft(run, config, async (figcraft) => {
    await openMockup(figcraft, file);
    return figcraft.callTool('run_command', { command: 'comment.list', params: { page: 'all', filter: 'open' } });
  });
  const parsed = threadsSchema.safeParse(answer);
  if (parsed.success) return parsed.data.comments;
  throw new FactoryError({
    code: 'figcraft_failed',
    message: 'FigCraft comment.list returned a list factory cannot read. Nothing was changed.',
    where: 'figcraft',
    next: `Check the version of figcraft-cli, then run factory resume ${run.ticket} --changes again.`,
    exitCode: 1,
  });
}

interface ChangeMockupInput {
  config: Config;
  note: string;
  capIncrementUsd: number | undefined;
  minutesIncrement: number | undefined;
  spawner: Spawner;
  processTable: ProcessTable;
  runtime?: WorkerRuntime;
  cost?: CostOptions;
}

/**
 * One revision from the note and the open FigCraft comments, then the next version and a new pause. Also retries a revision that
 * stopped or crashed: the run then left `changes_requested`. Everything is checked before the run is changed.
 */
export async function changeMockup(run: Run, input: ChangeMockupInput) {
  const { config } = input;
  const { runId, repo, ticket, context } = run;
  const { env, deps, log } = context;
  const previousStatus = run.status();
  const left = phaseToResume(context, runId);
  const pause = latestPause(run.context.reader, run.runId);
  if ((left !== 'awaiting_mockup_approval' && left !== 'changes_requested') || pause === undefined) throw notWaiting(run);

  const model = plannerModel({ config });
  const { runtime } = input;
  const bindings = plannerBindings({ env, deps, config, flow: run.flow, log, runtime: runtime && (() => runtime), cost: input.cost });
  const worktree = requireWorktree(context, runId, ticket).path;
  const newCap = openBudget(run, bindings.cost).raise({ usd: input.capIncrementUsd, minutes: input.minutesIncrement });
  const threads = pause.mockup === null ? [] : await openThreads(run, config, pause.mockup.file);
  const note = input.note.trim();
  if (note === '' && threads.length === 0) {
    throw refused({
      code: 'changes_missing',
      message: `There is nothing to change in ${ticket}: no --note${pause.mockup === null ? '' : ' and no open comment in the mockup'}. Nothing was started.`,
      where: '--note',
      next: `Pass the change, for example factory resume ${ticket} --changes --note "...".`,
    });
  }
  const feedback = [
    ...(note === '' ? [] : [`Note: ${note}`]),
    ...(threads.length === 0 ? [] : [`Comments on the mockup, as JSON: ${JSON.stringify(threads)}`]),
  ].join('\n');

  await claimRun(run, input.processTable);
  const stopped = await stopRunProcesses({ ...context, runId, spawner: input.spawner, processTable: input.processTable });
  stopOnInterruptedBreach(run, { left, worktree });
  run.transition(left, { resume: true });
  run.transition('changes_requested');
  if (newCap !== undefined) log.updateRunCap(runId, newCap);
  log.appendEvent({
    run_id: runId,
    type: 'resumed',
    payload: {
      from: previousStatus,
      step: null,
      base_commit: run.baseCommit(),
      cap_usd_effective: newCap ?? null,
      processes: stopped.processes,
      minutes_added: input.minutesIncrement ?? null,
    },
  });

  const folder = openRunFolder(env, { repo, ticket }).run(runId);
  const { refsDir } = folder.figcraft;
  try {
    return await refinePass(run, {
      config,
      model,
      bindings,
      worktree,
      packPath: folder.pack.path,
      references: existsSync(refsDir) ? readdirSync(refsDir).sort().map((name) => join(refsDir, name)) : [],
      revision: { feedback, resolveComments: threads.map(({ id }) => id), hadMockup: pause.mockup !== null },
    });
  } catch (error) {
    const status = run.status();
    if (status === 'breach') throw error;
    const raise = status === 'budget' ? ` and add ${capFlag(context.reader, runId)}` : status === 'timeout' ? ' and add --minutes +15' : '';
    const next = `Run factory resume ${ticket} --changes again with the same --note${raise}.`;
    // Replaces the generic next action of the stop, which names abandon.
    stop(run, status === 'changes_requested' ? 'needs_human' : status, { next, worktreePath: worktree });
    if (!(error instanceof FactoryError)) throw error;
    const { code, message, where, exitCode } = error;
    throw new FactoryError({ code, message, where, next, exitCode });
  }
}
