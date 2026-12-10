import { existsSync } from 'node:fs';

import { loadConfig } from '../config/load.js';
import { createCursorAgentRuntime } from '../adapters/cursor-agent.js';
import { flowCaps } from '../cost/caps.js';
import { openEventLog, openEventLogReadOnly, prependUpgradeWarnings } from '../event-log/open.js';
import { createSystemDeps } from '../platform/deps.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { createPosixProcessTable } from '../ports/process-table.js';
import { createPosixSpawner } from '../ports/spawner.js';
import { resumeRun, runNotFound, type ResumeRunOptions } from '../resume/resume-run.js';
import { isSlug, runFolderPath } from '../run-folder/path.js';
import { findLatestRun } from '../run-state/find-run.js';
import { STUB_BUILD_STEP } from '../run-state/stub-pipeline.js';
import { recordedWorktree } from '../worktree/recorded.js';
import { refused } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { runApprove } from './approve.js';
import { checkoutRoot, repoNameOf } from './checkout.js';
import { runRevise } from './revise.js';
import type { CommandDef } from './router.js';

/** What a test (or a later caller) can inject into the command; the rest comes from the real system. */
export type ResumeCommandOptions = Pick<
  ResumeRunOptions,
  'deps' | 'runtime' | 'spawner' | 'processTable' | 'stages' | 'cost'
>;

/**
 * The only pipeline there is until `factory run` exists: the stub build step, then the later stub phases,
 * which are only entered (they have no work yet). Listing them lets `--from verify` name a real phase.
 */
const DEFAULT_STAGES: ResumeRunOptions['stages'] = [
  { phase: 'building', steps: [STUB_BUILD_STEP] },
  { phase: 'gating', steps: [] },
  { phase: 'verifying', steps: [] },
  { phase: 'reviewing', steps: [] },
  { phase: 'opening_pr', steps: [] },
];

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
export function createResumeCommand(options: Partial<ResumeCommandOptions> = {}): CommandDef {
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
      const ticket = positionals[0] ?? '';
      if (!isSlug(ticket)) {
        throw refused({
          code: 'ticket_invalid',
          message: `The ticket "${ticket}" is not a valid ticket key. Use letters, digits, ".", "_" or "-" only.`,
          where: 'ticket',
          next: 'Pass the ticket key, for example `factory resume FE-123`.',
        });
      }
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

      if (!existsSync(resolveFactoryPaths(env).dbPath)) throw runNotFound(repo, ticket);
      const deps = options.deps ?? createSystemDeps();
      const log = openEventLog({ env, deps, factoryVersion: packageVersion });
      const reader = openEventLogReadOnly({ env });
      try {
        const run = findLatestRun(reader, repo, ticket);
        if (run === undefined) throw runNotFound(repo, ticket);
        const processTable = options.processTable ?? createPosixProcessTable();
        const spawner = options.spawner ?? createPosixSpawner({ processTable, deps });
        const config = loadConfig({ env, repoPath: checkout }).config;
        const resumeOptions: ResumeRunOptions = {
          env,
          deps,
          log,
          reader,
          runtime: options.runtime ?? createCursorAgentRuntime({ spawner, processTable, deps, eventLog: log }),
          spawner,
          processTable,
          repo,
          ticket,
          stages: options.stages ?? DEFAULT_STAGES,
          cost: options.cost ?? {
            rateTable: config.rate_table,
            minutes: flowCaps(config.caps, run.flow).minutes,
            expectedUsage: [],
          },
        };
        if (from !== undefined) resumeOptions.from = from;
        if (capIncrementUsd !== undefined) resumeOptions.capIncrementUsd = capIncrementUsd;
        if (minutesIncrement !== undefined) resumeOptions.minutesIncrement = minutesIncrement;
        const outcome = await resumeRun(resumeOptions);

        const worktree = recordedWorktree(reader, outcome.runId) ?? '';
        const runFolder = runFolderPath(env, repo, ticket);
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
      } finally {
        log.close();
        reader.close();
      }
    },
  };
}

export const resumeCommand: CommandDef = createResumeCommand();
