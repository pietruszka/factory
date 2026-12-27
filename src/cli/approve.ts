import { existsSync, readFileSync } from 'node:fs';

import { prependUpgradeWarnings, type EventLog, type EventLogReadOnly } from '../event-log/open.js';
import { createSystemDeps, type Deps } from '../platform/deps.js';
import { refused } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { parseTicketKey } from '../platform/ticket-key.js';
import { validatePlan } from '../plan/contract.js';
import { readContextPack } from '../plan/context-pack.js';
import { openRunFolder } from '../run-folder/folder.js';
import { evidenceOf } from '../run-folder/intake.js';
import { approvalHash } from '../run-folder/progress.js';
import { openPlanApproval } from '../run-state/approval.js';
import { withRun, type Run } from '../session/session.js';
import { textAtCommit } from '../worktree/git.js';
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

interface TicketRun {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  checkout: string;
  repo: string;
  ticket: string;
  runId: string;
  flow: string;
  log: EventLog;
  reader: EventLogReadOnly;
  markdown: string;
  pack: NonNullable<ReturnType<typeof readContextPack>>;
  run: Run;
}

/**
 * Finds the open run of `ticket` in this checkout and reads its `plan.md` and context pack.
 * Refuses (exit 2) unless the run is `awaiting_approval` and both files are there.
 */
export function withTicketRun<T>(
  { command, ticket: rawTicket, cwd, packageVersion, deps }: OpenTicketRunOptions,
  body: (opened: TicketRun) => T | Promise<T>,
): Promise<T> {
  const ticket = parseTicketKey(rawTicket, `factory ${command} FE-123`);
  const env = process.env;
  const checkout = checkoutRoot(env, cwd, command);
  const repo = repoNameOf(env, checkout);
  const systemDeps = deps ?? createSystemDeps();
  return withRun(
    {
      env,
      deps: systemDeps,
      factoryVersion: packageVersion,
      repo,
      ticket,
      which: 'open',
      lead: 'running-or-stopped',
      did: command === 'approve' ? 'approved' : 'revised',
      where: 'ticket',
      next: 'Check the ticket and run the command from the checkout the run belongs to.',
    },
    async (run, session) => {
      const { runId, flow } = run;
      const status = run.status();
      if (status !== 'awaiting_approval') {
        throw refused({
          code: 'not_awaiting_approval',
          message: `Run ${runId} of ${ticket} is ${status}, not awaiting_approval.`,
          where: `runs.status (${runId})`,
          next: `Check the run with \`factory status ${ticket}\`.`,
          nextCommand: `factory status ${ticket}`,
        });
      }
      const folder = openRunFolder(env, { repo, ticket }).run(runId);
      const planPath = folder.plan.path;
      if (!existsSync(planPath)) {
        throw refused({
          code: 'plan_missing',
          message: `Run ${runId} has no plan.md, so there is nothing to ${command}.`,
          where: planPath,
          next: `Run \`factory plan ${ticket}\` again.`,
          nextCommand: `factory plan ${ticket}`,
        });
      }
      const pack = readContextPack({ env, repo, ticket, runId });
      if (pack === undefined) {
        throw refused({
          code: 'pack_missing',
          message: `Run ${runId} has no readable context pack, so the plan cannot be checked.`,
          where: folder.pack.path,
          next: `Run \`factory plan ${ticket}\` again.`,
          nextCommand: `factory plan ${ticket}`,
        });
      }
      return body({
        env,
        deps: systemDeps,
        checkout,
        repo,
        ticket,
        runId,
        flow,
        log: session.log,
        reader: session.reader,
        markdown: readFileSync(planPath, 'utf8'),
        pack,
        run,
      });
    },
  );
}

/** The `--client` value, `cli` when it is absent. Another form is refused. */
export function clientName(client = 'cli'): string {
  if (!CLIENT_PATTERN.test(client)) {
    throw refused({
      code: 'client_invalid',
      message: `The --client value "${client}" is not a client name.`,
      where: '--client',
      next: 'Use letters, digits, ".", "_" or "-", up to 32 characters, starting with a letter or digit. For example --client opencode.',
    });
  }
  return client;
}

/** Records an approval of the current `plan.md`, or says it is already approved. Does not build. */
export function runApprove({ ticket, cwd, packageVersion, client: givenClient, deps }: ApproveOptions) {
  const client = clientName(givenClient);
  return withTicketRun({ command: 'approve', ticket, cwd, packageVersion, deps }, (opened) => {
    const { env, checkout, repo, runId, markdown, pack, run } = opened;
    const verdict = validatePlan({
      markdown,
      criteria: pack.criteria,
      protectedGlobs: pack.protectedGlobs,
      riskTiers: pack.riskTiers,
      flow: run.flow,
      evidence: evidenceOf({ env, repo, ticket, runId })?.name,
      baseText: (path) => textAtCommit(env, checkout, run.baseCommit(), path),
    });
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
    const approval = openPlanApproval(opened.run);
    const already = approval.isCurrent();
    const planHash = already ? approvalHash(markdown) : approval.record({ approver: APPROVER, client }).planHash;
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
  });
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
