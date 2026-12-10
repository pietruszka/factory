import { existsSync } from 'node:fs';

import { abandonRun } from '../abandon/abandon-run.js';
import { openEventLog, openEventLogReadOnly, prependUpgradeWarnings } from '../event-log/open.js';
import { createSystemDeps } from '../platform/deps.js';
import { refused, type FactoryError } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { createPosixProcessTable } from '../ports/process-table.js';
import { createPosixSpawner } from '../ports/spawner.js';
import { runFolderPath, isSlug } from '../run-folder/path.js';
import { findOpenRun } from '../run-state/find-run.js';
import { recordedWorktree } from '../worktree/recorded.js';
import { checkoutRoot, repoNameOf } from './checkout.js';
import type { CommandDef } from './router.js';

const REASONS = ['style', 'tests', 'behaviour', 'scope', 'incomplete', 'superseded'] as const;
const REASON_LIST = REASONS.join(', ');

/** A flag value without surrounding blanks; a blank flag is the same as no flag. */
const trimmed = (text: string | undefined): string | undefined => {
  const value = text?.trim();
  return value === '' ? undefined : value;
};

const runNotFound = (repo: string, ticket: string): FactoryError =>
  refused({
    code: 'run_not_found',
    message: `There is no running or stopped run for ${ticket} in ${repo}. Nothing was written.`,
    where: ticket,
    next: 'Check the ticket and run the command from the checkout of the repo the run belongs to.',
  });

export const abandonCommand: CommandDef = {
  description: 'End the open run of a ticket, keep its worktree, and free its slot.',
  positionals: ['ticket'],
  options: { reason: { type: 'string' }, note: { type: 'string' } },
  run: async ({ positionals, values, cwd, packageVersion }) => {
    const ticket = positionals[0] ?? '';
    if (!isSlug(ticket)) {
      throw refused({
        code: 'ticket_invalid',
        message: `The ticket "${ticket}" is not a valid ticket key. Use letters, digits, ".", "_" or "-" only.`,
        where: 'ticket',
        next: 'Pass the ticket key, for example `factory abandon FE-123`.',
      });
    }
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
      const result = await abandonRun({ env, deps, log, reader, runId, spawner, processTable, reason, note });

      const worktree = recordedWorktree(reader, runId);
      const runFolder = runFolderPath(env, repo, ticket);
      return {
        message: prependUpgradeWarnings(log.upgradeWarnings, [
          `Abandoned ${ticket} (run ${runId}); it was ${result.previousStatus}. Stopped ${result.processes.length} recorded process(es).`,
          worktree === undefined
            ? `No worktree was recorded for ${ticket} (run ${runId}).`
            : `The worktree was kept at ${worktree}.`,
          `Run folder: ${runFolder}`,
        ].join('\n')),
        data: {
          run_id: runId,
          ticket,
          repo,
          status: 'abandoned',
          reason,
          note: note ?? null,
          worktree,
          run_folder: runFolder,
          processes: result.processes,
        },
        nextCommand: `factory run ${ticket}`,
      };
    } finally {
      log.close();
      reader.close();
    }
  },
};
