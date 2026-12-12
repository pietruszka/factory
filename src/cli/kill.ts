import { existsSync } from 'node:fs';

import { openEventLog, openEventLogReadOnly, prependUpgradeWarnings } from '../event-log/open.js';
import { killRun } from '../kill/kill-run.js';
import { createSystemDeps } from '../platform/deps.js';
import { refused, type FactoryError } from '../platform/errors.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { parseTicketKey } from '../platform/ticket-key.js';
import { createPosixProcessTable } from '../ports/process-table.js';
import { createPosixSpawner } from '../ports/spawner.js';
import { openRunFolder } from '../run-folder/folder.js';
import { findOpenRun } from '../run-state/find-run.js';
import { openRecordedWorktree } from '../worktree/handle.js';
import { checkoutRoot, repoNameOf } from './checkout.js';
import type { CommandDef } from './router.js';

const runNotFound = (repo: string, ticket: string): FactoryError =>
  refused({
    code: 'run_not_found',
    message: `There is no running or stopped run for ${ticket} in ${repo}. Nothing was signalled.`,
    where: ticket,
    next: 'Check the ticket and run the command from the checkout of the repo the run belongs to.',
  });

export const killCommand: CommandDef = {
  description: 'Stop the run of a ticket in this checkout and keep its worktree.',
  positionals: ['ticket'],
  run: async ({ positionals, cwd, packageVersion }) => {
    const ticket = parseTicketKey(positionals[0] ?? '', 'factory kill FE-123');
    const env = process.env;
    const checkout = checkoutRoot(env, cwd, 'kill');
    const repo = repoNameOf(env, checkout);

    const { dbPath } = resolveFactoryPaths(env);
    if (!existsSync(dbPath)) throw runNotFound(repo, ticket);
    const deps = createSystemDeps();
    const log = openEventLog({ env, deps, factoryVersion: packageVersion });
    const reader = openEventLogReadOnly({ env });
    try {
      const runId = findOpenRun(reader, repo, ticket)?.runId;
      if (runId === undefined) throw runNotFound(repo, ticket);
      const processTable = createPosixProcessTable();
      const spawner = createPosixSpawner({ processTable, deps });
      const result = await killRun({ env, deps, log, reader, runId, spawner, processTable });

      const worktree = openRecordedWorktree({ env, deps, log, reader }, runId)?.path;
      const runFolder = openRunFolder(env, { repo, ticket }).path;
      return {
        message: prependUpgradeWarnings(log.upgradeWarnings, [
          `Killed ${ticket} (run ${runId}); it was ${result.previousStatus}. Stopped ${result.processes.length} recorded process(es).`,
          worktree === undefined
            ? `No worktree was recorded for ${ticket} (run ${runId}).`
            : `The worktree was kept at ${worktree}.`,
          `Run folder: ${runFolder}`,
        ].join('\n')),
        data: { run_id: runId, ticket, repo, worktree, run_folder: runFolder, processes: result.processes },
        nextCommand: `factory resume ${ticket}`,
      };
    } finally {
      log.close();
      reader.close();
    }
  },
};
