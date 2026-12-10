import { existsSync } from 'node:fs';

import { openEventLog, openEventLogReadOnly, prependUpgradeWarnings, type EventLogReadOnly } from '../event-log/open.js';
import { OUTCOMES, type OutcomeInput } from '../event-log/schema.js';
import { createSystemDeps, type Deps } from '../platform/deps.js';
import { internal, refused, type FactoryError } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { writeReport } from '../run-folder/report.js';
import { runFolderPath, isSlug } from '../run-folder/path.js';
import { findLatestRun } from '../run-state/find-run.js';
import { PHASES } from '../run-state/transition.js';
import { recordedWorktree } from '../worktree/recorded.js';
import { checkoutRoot, repoNameOf } from './checkout.js';
import type { CommandDef } from './router.js';

/** What a test can inject into the command; the rest comes from the real system. */
export interface OutcomeCommandOptions {
  deps: Deps;
}

const REASONS = ['style', 'tests', 'behaviour', 'scope', 'incomplete', 'superseded'] as const;
const OUTCOME_LIST = OUTCOMES.join(', ');
const REASON_LIST = REASONS.join(', ');

interface RecordedOutcome {
  outcome: string;
  reason: string | null;
  run_id: string;
  note: string | null;
}

/** A flag value without surrounding blanks; a blank flag is the same as no flag. */
const trimmed = (text: string | undefined): string | undefined => {
  const value = text?.trim();
  return value === '' ? undefined : value;
};

const runNotFound = (repo: string, ticket: string): FactoryError =>
  refused({
    code: 'run_not_found',
    message: `There is no run for ${ticket} in ${repo}. Nothing was recorded.`,
    where: ticket,
    next: 'Check the ticket and run the command from the checkout of the repo the run belongs to.',
  });

const reasonNext = `Pass --reason with one of: ${REASON_LIST}.`;

/** The newest outcomes row of the run, as `data` shows it. */
function recordedOutcome(reader: EventLogReadOnly, runId: string): RecordedOutcome {
  const row = reader.query('SELECT outcome, reason, note FROM outcomes WHERE run_id = ? ORDER BY id DESC LIMIT 1', runId)[0];
  if (row === undefined) {
    throw internal({
      code: 'outcome_not_read_back',
      message: `The outcome just recorded for run ${runId} could not be read back.`,
      where: 'outcomes',
      next: 'Run `factory status <ticket>` to check the latest outcome, then report this as a factory bug.',
    });
  }
  return {
    outcome: String(row.outcome),
    reason: jsonText.safeParse(row.reason).data ?? null,
    run_id: runId,
    note: jsonText.safeParse(row.note).data ?? null,
  };
}

/**
 * `factory outcome <ticket> <outcome>`: appends one outcomes row for the latest run of the ticket in this
 * checkout's repo, when that run is not in a phase. Rows are never edited; the newest one counts.
 */
export function createOutcomeCommand(options: Partial<OutcomeCommandOptions> = {}): CommandDef {
  return {
    description: 'Record how the latest ended run of a ticket ended.',
    positionals: ['ticket', 'outcome'],
    options: { reason: { type: 'string' }, note: { type: 'string' } },
    run: ({ positionals, values, cwd, packageVersion }) => {
      const ticket = positionals[0] ?? '';
      const text = positionals[1] ?? '';
      if (!isSlug(ticket)) {
        throw refused({
          code: 'ticket_invalid',
          message: `The ticket "${ticket}" is not a valid ticket key. Use letters, digits, ".", "_" or "-" only.`,
          where: 'ticket',
          next: 'Pass the ticket key, for example `factory outcome FE-123 accepted`.',
        });
      }
      const outcome = OUTCOMES.find((item) => item === text);
      if (outcome === undefined) {
        throw refused({
          code: 'outcome_invalid',
          message: `The outcome "${text}" is not one of: ${OUTCOME_LIST}.`,
          where: 'outcome',
          next: `Pass one of: ${OUTCOME_LIST}.`,
        });
      }
      const reason = trimmed(jsonText.safeParse(values.reason).data);
      if (reason !== undefined && !REASONS.some((item) => item === reason)) {
        throw refused({
          code: 'reason_invalid',
          message: `The reason "${reason}" is not one of: ${REASON_LIST}.`,
          where: 'reason',
          next: reasonNext,
        });
      }
      if (reason === undefined && outcome !== 'accepted') {
        throw refused({
          code: 'reason_required',
          message: `The outcome "${outcome}" needs --reason. Pass one of: ${REASON_LIST}.`,
          where: 'reason',
          next: reasonNext,
        });
      }
      const note = trimmed(jsonText.safeParse(values.note).data);

      const env = process.env;
      const repo = repoNameOf(env, checkoutRoot(env, cwd, 'outcome'));
      if (!existsSync(resolveFactoryPaths(env).dbPath)) throw runNotFound(repo, ticket);
      const log = openEventLog({ env, deps: options.deps ?? createSystemDeps(), factoryVersion: packageVersion });
      try {
        const reader = openEventLogReadOnly({ env });
        try {
          const run = findLatestRun(reader, repo, ticket);
          if (run === undefined) throw runNotFound(repo, ticket);
          if (PHASES.some((phase) => phase === run.status)) {
            throw refused({
              code: 'run_not_ended',
              message: `Run ${run.runId} of ${ticket} has not ended (it is ${run.status}). Nothing was recorded.`,
              where: `runs.status (${run.runId})`,
              next: `Wait until the run has left its phase, then run \`factory outcome ${ticket} <outcome>\` again.`,
            });
          }
          const input: OutcomeInput = { run_id: run.runId, outcome };
          if (reason !== undefined) input.reason = reason;
          if (note !== undefined) input.note = note;
          log.appendOutcome(input);
          const hasFolder = existsSync(runFolderPath(env, repo, ticket));
          const worktree = recordedWorktree(reader, run.runId);
          if (hasFolder && worktree !== undefined) {
            writeReport({ env, log: reader, runId: run.runId, worktreePath: worktree });
          }
          const sentence = `Recorded ${outcome}${reason === undefined ? '' : ` (${reason})`} for ${ticket} (run ${run.runId}).`;
          const rewrite = !hasFolder
            ? ' The run folder is gone, so report.md was not rewritten.'
            : worktree === undefined
              ? ' No worktree was recorded, so report.md was not rewritten.'
              : '';
          return {
            message: prependUpgradeWarnings(log.upgradeWarnings, `${sentence}${rewrite}`),
            data: recordedOutcome(reader, run.runId),
            nextCommand: `factory status ${ticket}`,
          };
        } finally {
          reader.close();
        }
      } finally {
        log.close();
      }
    },
  };
}

export const outcomeCommand: CommandDef = createOutcomeCommand();
