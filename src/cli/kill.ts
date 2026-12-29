import { prependUpgradeWarnings } from '../event-log/open.js';
import { killRun, profileLeftLine } from '../kill/kill-run.js';
import { createSystemDeps } from '../platform/deps.js';
import { parseTicketKey } from '../platform/ticket-key.js';
import { createPosixProcessTable } from '../ports/process-table.js';
import { createPosixSpawner } from '../ports/spawner.js';
import { openRunFolder } from '../run-folder/folder.js';
import { abandonThenPlan } from '../run-state/pre-approval-next.js';
import { withRun } from '../session/session.js';
import { openRecordedWorktree } from '../worktree/handle.js';
import { checkoutRoot, repoNameOf } from './checkout.js';
import type { CommandDef } from './router.js';

export const killCommand: CommandDef = {
  description: 'Stop the run of a ticket in this checkout and keep its worktree.',
  positionals: ['ticket'],
  run: async ({ positionals, cwd, packageVersion }) => {
    const ticket = parseTicketKey(positionals[0] ?? '', 'factory kill FE-123');
    const env = process.env;
    const checkout = checkoutRoot(env, cwd, 'kill');
    const repo = repoNameOf(env, checkout);

    const deps = createSystemDeps();
    return withRun(
      {
        env,
        deps,
        factoryVersion: packageVersion,
        repo,
        ticket,
        which: 'open',
        lead: 'running-or-stopped',
        did: 'signalled',
        where: ticket,
        next: 'Check the ticket and run the command from the checkout of the repo the run belongs to.',
      },
      async (run, session) => {
        const { log, reader } = session;
        const { runId } = run;
        const processTable = createPosixProcessTable();
        const spawner = createPosixSpawner({ processTable, deps });
        const result = await killRun({ run, spawner, processTable });

        const worktree = openRecordedWorktree({ env, deps, log, reader }, runId)?.path;
        const runFolder = openRunFolder(env, { repo, ticket }).path;
        return {
          message: prependUpgradeWarnings(log.upgradeWarnings, [
            result.previousStatus === 'needs_human'
              ? `Stopped ${result.processes.length} recorded process(es) of ${ticket} (run ${runId}). The run was waiting for you and stays needs_human.`
              : `Killed ${ticket} (run ${runId}); it was ${result.previousStatus}. Stopped ${result.processes.length} recorded process(es).`,
            worktree === undefined
              ? `No worktree was recorded for ${ticket} (run ${runId}).`
              : `The worktree was kept at ${worktree}.`,
            `Run folder: ${runFolder}`,
            ...profileLeftLine(result.profileLeft),
          ].join('\n')),
          data: { run_id: runId, ticket, repo, worktree, run_folder: runFolder, processes: result.processes },
          nextCommand:
            run.flow === 'C' ||
            result.previousStatus === 'preflight' ||
            result.previousStatus === 'routing' ||
            result.previousStatus === 'planning' ||
            result.previousStatus === 'awaiting_approval'
              ? abandonThenPlan(ticket).nextCommand
              : `factory resume ${ticket}`,
        };
      },
    );
  },
};
