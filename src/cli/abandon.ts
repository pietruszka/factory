import { abandonRun } from '../abandon/abandon-run.js';
import { prependUpgradeWarnings } from '../event-log/open.js';
import { createSystemDeps, type Deps } from '../platform/deps.js';
import { refused } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { parseTicketKey } from '../platform/ticket-key.js';
import { profileLeftLine, type KillRunResult } from '../kill/kill-run.js';
import { createPosixProcessTable } from '../ports/process-table.js';
import { createPosixSpawner } from '../ports/spawner.js';
import { openRunFolder } from '../run-folder/folder.js';
import { withRun } from '../session/session.js';
import { openRecordedWorktree } from '../worktree/handle.js';
import { checkoutRoot, repoNameOf } from './checkout.js';
import type { CommandDef } from './router.js';

const REASONS = ['style', 'tests', 'behaviour', 'scope', 'incomplete', 'superseded'] as const;
const REASON_LIST = REASONS.join(', ');

/** A flag value without surrounding blanks; a blank flag is the same as no flag. */
const trimmed = (text: string | undefined): string | undefined => {
  const value = text?.trim();
  return value === '' ? undefined : value;
};

export interface AbandonOpenOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  factoryVersion: string;
  repo: string;
  ticket: string;
  reason: string;
  note?: string;
}

export interface AbandonedOpenRun {
  runId: string;
  previousStatus: string;
  processes: KillRunResult['processes'];
  profileLeft: KillRunResult['profileLeft'];
  worktree: string | undefined;
  runFolder: string;
  upgradeWarnings: readonly string[];
}

/** Ends the open run of the ticket. Throws `run_not_found` when there is none. */
export async function abandonOpenRun(options: AbandonOpenOptions): Promise<AbandonedOpenRun> {
  const { env, deps, factoryVersion, repo, ticket, reason, note } = options;
  return withRun(
    {
      env,
      deps,
      factoryVersion,
      repo,
      ticket,
      which: 'open',
      lead: 'running-or-stopped',
      did: 'written',
      where: ticket,
      next: 'Check the ticket and run the command from the checkout of the repo the run belongs to.',
    },
    async (run, session) => {
      const { log, reader } = session;
      const { runId } = run;
      const processTable = createPosixProcessTable();
      const spawner = createPosixSpawner({ processTable, deps });
      const result = await abandonRun({ run, spawner, processTable, reason, note });
      return {
        runId,
        previousStatus: result.previousStatus,
        processes: result.processes,
        profileLeft: result.profileLeft,
        worktree: openRecordedWorktree({ env, deps, log, reader }, runId)?.path,
        runFolder: openRunFolder(env, { repo, ticket }).path,
        upgradeWarnings: log.upgradeWarnings,
      };
    },
  );
}

export const abandonCommand: CommandDef = {
  description: 'End the open run of a ticket, keep its worktree, and free its slot.',
  positionals: ['ticket'],
  options: { reason: { type: 'string' }, note: { type: 'string' } },
  run: async ({ positionals, values, cwd, packageVersion }) => {
    const ticket = parseTicketKey(positionals[0] ?? '', 'factory abandon FE-123');
    const reason = trimmed(jsonText.safeParse(values.reason).data) ?? 'superseded';
    if (!REASONS.some((item) => item === reason)) {
      throw refused({
        code: 'reason_invalid',
        message: `The reason "${reason}" is not one of: ${REASON_LIST}.`,
        where: 'reason',
        next: `Pass --reason with one of: ${REASON_LIST}.`,
      });
    }
    const note = trimmed(jsonText.safeParse(values.note).data);

    const env = process.env;
    const checkout = checkoutRoot(env, cwd, 'abandon');
    const repo = repoNameOf(env, checkout);
    const deps = createSystemDeps();
    const abandoned = await abandonOpenRun({
      env,
      deps,
      factoryVersion: packageVersion,
      repo,
      ticket,
      reason,
      note,
    });
    return {
      message: prependUpgradeWarnings(abandoned.upgradeWarnings, [
        `Abandoned ${ticket} (run ${abandoned.runId}); it was ${abandoned.previousStatus}. Stopped ${abandoned.processes.length} recorded process(es).`,
        abandoned.worktree === undefined
          ? `No worktree was recorded for ${ticket} (run ${abandoned.runId}).`
          : `The worktree was kept at ${abandoned.worktree}.`,
        `Run folder: ${abandoned.runFolder}`,
        ...profileLeftLine(abandoned.profileLeft),
      ].join('\n')),
      data: {
        run_id: abandoned.runId,
        ticket,
        repo,
        status: 'abandoned',
        reason,
        note: note ?? null,
        worktree: abandoned.worktree,
        run_folder: abandoned.runFolder,
        processes: abandoned.processes,
      },
      nextCommand: `factory run ${ticket}`,
    };
  },
};
