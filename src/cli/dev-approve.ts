import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { prependUpgradeWarnings } from '../event-log/open.js';
import { createSystemDeps } from '../platform/deps.js';
import { resolveComparablePath } from '../platform/path-helpers.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { parseTicketKey } from '../platform/ticket-key.js';
import { openRunFolder } from '../run-folder/folder.js';
import { recordApproval } from '../run-state/approval.js';
import { withRun } from '../session/session.js';
import { refused } from '../platform/errors.js';
import { checkoutRoot, repoNameOf } from './checkout.js';
import { throwawayHome } from './dev-init.js';
import type { CommandDef } from './router.js';

const SANDBOX_REPO = 'todo-app';
/** The script the fake worker runs; it is part of every command line the fake worker records. */
const FAKE_WORKER_SCRIPT = 'fake-worker-child';

const APPROVER = 'agent-debug';
const CLIENT = 'dev-harness';

/**
 * `factory dev-approve <ticket>`: dev only. Records an approval for a run of the sandbox repo in a throwaway
 * factory home (D-18). A run whose worker is not the fake worker is refused unless `FACTORY_LIVE` is `1`.
 * It is not `factory approve`. Every guard runs before the approval row.
 */
export const devApproveCommand: CommandDef = {
  description: 'Dev only: approve the plan of a sandbox run in a throwaway factory home.',
  skipGitCheck: true,
  positionals: ['ticket'],
  run: ({ positionals, cwd, packageVersion }) => {
    const ticket = parseTicketKey(positionals[0] ?? '', 'factory dev-approve FE-123');
    const env = process.env;
    throwawayHome(env, 'dev-approve');
    const { sandboxRoot } = resolveFactoryPaths(env);

    const checkout = checkoutRoot(env, cwd, 'dev-approve');
    if (resolveComparablePath(checkout) !== resolveComparablePath(join(sandboxRoot, SANDBOX_REPO))) {
      throw refused({
        code: 'dev_repo_not_sandbox',
        message: `${checkout} is not the sandbox repo, so dev-approve will not approve a run of it.`,
        where: checkout,
        next: `Run \`factory dev-approve ${ticket}\` from ${join(sandboxRoot, SANDBOX_REPO)}, the sample unpacked by \`factory dev-init --sample\`.`,
      });
    }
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
        did: 'approved',
        where: ticket,
        next: 'Check the ticket and run the command from the sandbox checkout the run belongs to.',
      },
      (run, session) => {
        const { log, reader } = session;
        const { runId } = run;
        const commands = reader.query('SELECT command FROM processes WHERE run_id = ?', runId).map((row) => String(row.command));
        if (env.FACTORY_LIVE !== '1' && commands.some((command) => !command.includes(FAKE_WORKER_SCRIPT))) {
          throw refused({
            code: 'dev_worker_not_fake',
            message: `Run ${runId} has a process that is not the fake worker, so dev-approve will not approve it.`,
            where: `processes (${runId})`,
            next: 'dev-approve only works for runs whose worker is the fake worker.',
          });
        }

        const planPath = openRunFolder(env, { repo, ticket }).plan.path;
        if (!existsSync(planPath)) {
          throw refused({
            code: 'plan_missing',
            message: `Run ${runId} has no plan.md, so there is nothing to approve.`,
            where: planPath,
            next: 'Plan the run first, then run dev-approve again.',
          });
        }

        // Also writes the run folder's plan.approved, which a flow-A run needs before it can pass.
        const planHash = recordApproval({
          env,
          deps,
          log,
          repo,
          ticket,
          runId,
          markdown: readFileSync(planPath, 'utf8'),
          approver: APPROVER,
          client: CLIENT,
        }).planHash;
        return {
          message: prependUpgradeWarnings(
            log.upgradeWarnings,
            `Approved ${ticket} (run ${runId}) with plan hash ${planHash}. Approver ${APPROVER}, client ${CLIENT}.`,
          ),
          data: { run_id: runId, ticket, repo, plan_hash: planHash, hash_algo: 'sha256', approver: APPROVER, client: CLIENT },
        };
      },
    );
  },
};
