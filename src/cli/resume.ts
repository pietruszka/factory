import { loadConfig } from '../config/load.js';
import { createCursorAgentRuntime } from '../adapters/cursor-agent.js';
import { openBudget } from '../cost/budget.js';
import { flowCaps } from '../cost/caps.js';
import type { CostOptions } from '../cost/types.js';
import { prependUpgradeWarnings } from '../event-log/open.js';
import type { GateRunner } from '../gates/gate.js';
import { createSystemDeps, type Deps } from '../platform/deps.js';
import { parseTicketKey } from '../platform/ticket-key.js';
import type { CodeHost } from '../ports/code-host.js';
import { createGhCodeHost } from '../ports/gh-code-host.js';
import { createPosixProcessTable } from '../ports/process-table.js';
import { runCommand } from '../ports/run-command.js';
import { createPosixSpawner } from '../ports/spawner.js';
import { createGateCommandRunner, runShellCommand } from '../ports/shell-command.js';
import { createUiPorts, type UiPorts } from '../ports/ui-browser.js';
import { continueRun } from '../run/build.js';
import { resumeNotFound, resumeRun, type ResumeRunOptions } from '../resume/resume-run.js';
import { openRunFolder } from '../run-folder/folder.js';
import { withRun } from '../session/session.js';
import { openRecordedWorktree } from '../worktree/handle.js';
import type { CommandRunner } from '../worktree/install.js';
import { refused } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { runApprove } from './approve.js';
import { checkoutRoot, repoNameOf } from './checkout.js';
import { runRevise } from './revise.js';
import type { CommandDef } from './router.js';

/** What a test (or a later caller) can inject into the command; the rest comes from the real system. */
export type ResumeCommandOptions = Partial<
  Pick<ResumeRunOptions, 'runtime' | 'spawner' | 'processTable' | 'stages'>
> & {
  deps?: Deps;
  cost?: CostOptions;
  codeHost?: CodeHost;
  installRun?: CommandRunner;
  gateRun?: GateRunner;
  ui?: UiPorts;
};

/** `--cap` is a plus sign and a dollar amount above zero: `+$2` or `+$0.50`. Returns the dollars. */
function parseCap(value: string): number {
  const amount = /^\+\$(\d+(?:\.\d+)?)$/.exec(value)?.[1];
  if (amount === undefined || Number(amount) <= 0) {
    throw refused({
      code: 'cap_invalid',
      message: `The --cap value "${value}" is not a plus sign and a dollar amount.`,
      where: '--cap',
      next: "Pass an increment such as --cap '+$2' (quote it, because $ is special in a shell).",
    });
  }
  return Number(amount);
}

/** `--minutes` is a plus sign and a whole number of minutes above zero: `+15`. Returns the minutes. */
function parseMinutes(value: string): number {
  const amount = /^\+(\d+)$/.exec(value)?.[1];
  if (amount === undefined || Number(amount) < 1) {
    throw refused({
      code: 'minutes_invalid',
      message: `The --minutes value "${value}" is not a plus sign and a whole number of minutes.`,
      where: '--minutes',
      next: 'Pass an increment such as --minutes +15.',
    });
  }
  return Number(amount);
}

/**
 * `factory resume <ticket> [--from <step>] [--cap +$N] [--minutes +N]`: a thin wrapper around `resumeRun`.
 * `--cap` adds dollars and `--minutes` adds wall-clock minutes; a `timeout` run needs `--minutes`
 * (`minutes_required`) and a raise that still leaves it at the cap is `minutes_reached`. `--approve` and
 * `--changes` are aliases of `factory approve` and `factory revise`.
 */
export function createResumeCommand(options: ResumeCommandOptions = {}): CommandDef {
  return {
    description: 'Continue a stopped run of a ticket from its checkpoint.',
    options: {
      from: { type: 'string' },
      cap: { type: 'string' },
      minutes: { type: 'string' },
      approve: { type: 'boolean' },
      changes: { type: 'string' },
      client: { type: 'string' },
    },
    positionals: ['ticket'],
    run: async ({ positionals, values, cwd, packageVersion }) => {
      const ticket = parseTicketKey(positionals[0] ?? '', 'factory resume FE-123');
      const changes = jsonText.safeParse(values.changes).data;
      const client = jsonText.safeParse(values.client).data;
      const clash = (message: string) =>
        refused({ code: 'invalid_usage', message, where: 'resume', next: 'run `factory help`', nextCommand: 'factory help' });
      const alias = values.approve === true || changes !== undefined;
      if (alias && (values.from !== undefined || values.cap !== undefined || values.minutes !== undefined)) {
        throw clash('factory resume does not combine --approve or --changes with --from, --cap or --minutes.');
      }
      if (values.approve === true && changes !== undefined) throw clash('factory resume takes only one of --approve and --changes.');
      if (client !== undefined && values.approve !== true) throw clash('factory resume accepts --client only with --approve.');
      if (values.approve === true) return runApprove({ ticket, cwd, packageVersion, client, deps: options.deps });
      if (changes !== undefined) {
        const { runtime } = options;
        return runRevise({
          ticket,
          cwd,
          packageVersion,
          changes,
          deps: options.deps,
          runtime: runtime && (() => runtime),
          cost: options.cost,
        });
      }
      const from = jsonText.safeParse(values.from).data;
      const cap = jsonText.safeParse(values.cap);
      const capIncrementUsd = cap.success ? parseCap(cap.data) : undefined;
      const minutes = jsonText.safeParse(values.minutes);
      const minutesIncrement = minutes.success ? parseMinutes(minutes.data) : undefined;
      const env = process.env;
      const checkout = checkoutRoot(env, cwd, 'resume');
      const repo = repoNameOf(env, checkout);

      const deps = options.deps ?? createSystemDeps();
      return withRun(
        {
          env,
          deps,
          factoryVersion: packageVersion,
          repo,
          ticket,
          which: 'latest',
          ...resumeNotFound,
          where: ticket,
        },
        async (run, session) => {
          const { log } = session;
          const processTable = options.processTable ?? createPosixProcessTable();
          const spawner = options.spawner ?? createPosixSpawner({ processTable, deps });
          const config = loadConfig({ env, repoPath: checkout }).config;
          const cost = options.cost ?? {
            rateTable: config.rate_table,
            minutes: flowCaps(config.caps, run.flow).minutes,
            expectedUsage: [],
          };
          const budget = openBudget(run, cost);
          const runtime = options.runtime ?? createCursorAgentRuntime({ spawner, processTable, deps, eventLog: log });
          const shared = {
            runtime,
            spawner,
            processTable,
            budget,
            from,
            capIncrementUsd,
            minutesIncrement,
          };
          if (options.stages === undefined) {
            const opened = await resumeRun(run, {
              ...shared,
              continue: (ready) =>
                continueRun(run, {
                  checkout,
                  codeHost: options.codeHost ?? createGhCodeHost({ run: runCommand }),
                  config,
                  runtime: () => runtime,
                  cost,
                  installRun: options.installRun ?? runShellCommand,
                  gateRun: options.gateRun ?? createGateCommandRunner(deps),
                  ui: options.ui ?? createUiPorts(env, deps),
                  phase: ready.phase,
                  rerun: ready.rerun,
                }),
            });
            const commandResult = {
              message: prependUpgradeWarnings(log.upgradeWarnings, opened.message),
              data: opened.data,
            };
            if ('nextCommand' in opened && opened.nextCommand !== undefined) {
              return { ...commandResult, nextCommand: opened.nextCommand };
            }
            return commandResult;
          }
          const outcome = await resumeRun(run, { ...shared, stages: options.stages });

          const worktree = openRecordedWorktree(run.context, outcome.runId)?.path ?? '';
          const runFolder = openRunFolder(env, { repo, ticket }).path;
          const commandResult = {
            message: prependUpgradeWarnings(log.upgradeWarnings, [
              `Resumed ${ticket} (run ${outcome.runId}) from ${outcome.previousStatus}; it is now ${outcome.status}.`,
              `Started ${outcome.ran.length} step(s) and skipped ${outcome.skipped.length} that were already done.`,
              `Worktree: ${worktree}`,
              `Run folder: ${runFolder}`,
            ].join('\n')),
            data: {
              run_id: outcome.runId,
              ticket,
              repo,
              previous_status: outcome.previousStatus,
              status: outcome.status,
              ran: outcome.ran,
              skipped: outcome.skipped,
              worktree,
              run_folder: runFolder,
            },
          };
          if (outcome.status !== 'passed') return { ...commandResult, nextCommand: `factory resume ${ticket}` };
          return commandResult;
        },
      );
    },
  };
}

export const resumeCommand: CommandDef = createResumeCommand();
