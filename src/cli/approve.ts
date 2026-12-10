import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { openEventLog, openEventLogReadOnly, prependUpgradeWarnings } from '../event-log/open.js';
import { createSystemDeps, type Deps } from '../platform/deps.js';
import { refused } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { validatePlan } from '../plan/contract.js';
import { readContextPack } from '../plan/context-pack.js';
import { isSlug, runFolderPath } from '../run-folder/path.js';
import { approvalHash } from '../run-folder/progress.js';
import { approvalIsCurrent, recordApproval } from '../run-state/approval.js';
import { findOpenRun } from '../run-state/find-run.js';
import { checkoutRoot, repoNameOf } from './checkout.js';
import type { CommandDef } from './router.js';

interface OpenTicketRunOptions {
  command: 'approve' | 'revise';
  ticket: string;
  cwd: string;
  packageVersion: string;
  deps?: Deps;
}

interface ApproveOptions {
  ticket: string;
  cwd: string;
  packageVersion: string;
  client?: string;
  deps?: Deps;
}

interface ApproveCommandOptions {
  deps?: Deps;
}

const APPROVER = 'user';
const CLIENT_PATTERN = /^[a-z0-9][a-z0-9._-]{0,31}$/;

/**
 * Opens the event log for the open run of `ticket` in this checkout and reads its `plan.md` and context pack.
 * Refuses (exit 2) unless the run is `awaiting_approval` and both files are there. The caller closes the
 * handles with `close`.
 */
export function openTicketRun({ command, ticket, cwd, packageVersion, deps }: OpenTicketRunOptions) {
  if (!isSlug(ticket)) {
    throw refused({
      code: 'ticket_invalid',
      message: `The ticket "${ticket}" is not a valid ticket key. Use letters, digits, ".", "_" or "-" only.`,
      where: 'ticket',
      next: `Pass the ticket key, for example \`factory ${command} FE-123\`.`,
    });
  }
  const env = process.env;
  const checkout = checkoutRoot(env, cwd, command);
  const repo = repoNameOf(env, checkout);
  const verb = command === 'approve' ? 'approved' : 'revised';
  const notFound = refused({
    code: 'run_not_found',
    message: `There is no running or stopped run for ${ticket} in ${repo}. Nothing was ${verb}.`,
    where: 'ticket',
    next: 'Check the ticket and run the command from the checkout the run belongs to.',
  });
  if (!existsSync(resolveFactoryPaths(env).dbPath)) throw notFound;
  const systemDeps = deps ?? createSystemDeps();
  const log = openEventLog({ env, deps: systemDeps, factoryVersion: packageVersion });
  const reader = openEventLogReadOnly({ env });
  const close = (): void => {
    log.close();
    reader.close();
  };
  try {
    const run = findOpenRun(reader, repo, ticket);
    if (run === undefined) throw notFound;
    const { runId, status, flow } = run;
    if (status !== 'awaiting_approval') {
      throw refused({
        code: 'not_awaiting_approval',
        message: `Run ${runId} of ${ticket} is ${status}, not awaiting_approval.`,
        where: `runs.status (${runId})`,
        next: `Check the run with \`factory status ${ticket}\`.`,
        nextCommand: `factory status ${ticket}`,
      });
    }
    const planPath = join(runFolderPath(env, repo, ticket), 'plan.md');
    if (!existsSync(planPath)) {
      throw refused({
        code: 'plan_missing',
        message: `Run ${runId} has no plan.md, so there is nothing to ${command}.`,
        where: planPath,
        next: `Run \`factory plan ${ticket}\` again.`,
        nextCommand: `factory plan ${ticket}`,
      });
    }
    const pack = readContextPack({ env, repo, ticket });
    if (pack === undefined) {
      throw refused({
        code: 'pack_missing',
        message: `Run ${runId} has no readable context pack, so the plan cannot be checked.`,
        where: join(runFolderPath(env, repo, ticket), 'context', 'pack.json'),
        next: `Run \`factory plan ${ticket}\` again.`,
        nextCommand: `factory plan ${ticket}`,
      });
    }
    return { env, deps: systemDeps, checkout, repo, ticket, runId, flow, log, reader, close, markdown: readFileSync(planPath, 'utf8'), pack };
  } catch (error) {
    close();
    throw error;
  }
}

/** Records an approval of the current `plan.md`, or says it is already approved. Does not build. */
export function runApprove({ ticket, cwd, packageVersion, client = 'cli', deps }: ApproveOptions) {
  if (!CLIENT_PATTERN.test(client)) {
    throw refused({
      code: 'client_invalid',
      message: `The --client value "${client}" is not a client name.`,
      where: '--client',
      next: 'Use letters, digits, ".", "_" or "-", up to 32 characters, starting with a letter or digit. For example --client opencode.',
    });
  }
  const opened = openTicketRun({ command: 'approve', ticket, cwd, packageVersion, deps });
  try {
    const { env, repo, runId, markdown, pack } = opened;
    const verdict = validatePlan({ markdown, criteria: pack.criteria, protectedGlobs: pack.protectedGlobs });
    if (!verdict.ok) {
      throw refused({
        code: 'plan_invalid',
        message: verdict.error,
        where: 'plan.md',
        next: `Fix plan.md, then run \`factory approve ${ticket}\` again.`,
        nextCommand: `factory approve ${ticket}`,
      });
    }
    if (!verdict.approvable) {
      throw refused({
        code: 'plan_not_approvable',
        message: `This plan has blocking questions, so it cannot be approved yet.\n${verdict.questions.join('\n')}`,
        where: 'plan.md',
        next: `Answer them with \`factory revise ${ticket} --changes "..."\`, then approve.`,
        nextCommand: `factory revise ${ticket}`,
      });
    }
    const already = approvalIsCurrent({ env, reader: opened.reader, repo, ticket, runId });
    const planHash = already
      ? approvalHash(markdown)
      : recordApproval({ env, deps: opened.deps, log: opened.log, repo, ticket, runId, markdown, approver: APPROVER, client }).planHash;
    return {
      message: prependUpgradeWarnings(
        opened.log.upgradeWarnings,
        already
          ? `${ticket} (run ${runId}) is already approved for this plan. Nothing was written.`
          : `Approved ${ticket} (run ${runId}) with plan hash ${planHash}. Approver ${APPROVER}, client ${client}.`,
      ),
      data: {
        run_id: runId,
        ticket,
        repo,
        status: 'awaiting_approval',
        plan_hash: planHash,
        hash_algo: 'sha256',
        approver: APPROVER,
        client,
      },
      nextCommand: `factory run ${ticket}`,
    };
  } finally {
    opened.close();
  }
}

/** `factory approve <ticket> [--client <name>]`: approves the current plan.md and stops. */
export function createApproveCommand(options: ApproveCommandOptions = {}): CommandDef {
  return {
    description: 'Approve the current plan.md. Does not build.',
    options: { client: { type: 'string' } },
    positionals: ['ticket'],
    run: ({ positionals, values, cwd, packageVersion }) =>
      runApprove({
        ticket: positionals[0] ?? '',
        cwd,
        packageVersion,
        client: jsonText.safeParse(values.client).data,
        deps: options.deps,
      }),
  };
}

export const approveCommand: CommandDef = createApproveCommand();
