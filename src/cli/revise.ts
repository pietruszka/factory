import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { loadConfig } from '../config/load.js';
import { prependUpgradeWarnings } from '../event-log/open.js';
import type { CostOptions } from '../cost/types.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError, refused } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { runFolderPath } from '../run-folder/path.js';
import { voidApproval } from '../run-state/approval.js';
import { enterLoop } from '../run-state/loops.js';
import { runPlan } from '../run-state/plan.js';
import { requireRecordedWorktree } from '../worktree/recorded.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { openTicketRun } from './approve.js';
import { EXIT_CODES } from './exit-codes.js';
import type { PlanCommandOptions } from './plan.js';
import { plannerBindings, plannerModel } from './planner-setup.js';
import type { CommandDef } from './router.js';

interface ReviseCommandOptions {
  deps?: Deps;
  runtime?: PlanCommandOptions['runtime'];
  model?: string;
  writeScope?: WriteScopeOptions;
  /** For a test; production uses the flow's caps from the config. */
  cost?: CostOptions;
}

interface ReviseOptions extends ReviseCommandOptions {
  ticket: string;
  cwd: string;
  packageVersion: string;
  changes: string;
}

/** The lines that differ between two texts: `- ` for a deleted line, `+ ` for an inserted one. */
function planTextDiff(before: string, after: string): string {
  if (before === after) return 'The plan text is unchanged.';
  const a = before.split('\n');
  const b = after.split('\n');
  const width = b.length + 1;
  // Longest common subsequence of lines, filled from the end so the walk below runs forward.
  const common = new Array<number>((a.length + 1) * width).fill(0);
  const at = (i: number, j: number): number => common[i * width + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i * width + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const rows: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
    } else if (j === b.length || (i < a.length && at(i + 1, j) >= at(i, j + 1))) {
      rows.push(`- ${a[i] ?? ''}`);
      i++;
    } else {
      rows.push(`+ ${b[j] ?? ''}`);
      j++;
    }
  }
  return rows.join('\n');
}

/**
 * Reruns the planner on the current plan with `changes`, shows what changed, and voids the approval. The
 * approval is voided only after the planner returned a plan; a stopped revise keeps the old approval.
 */
export async function runRevise({ ticket, cwd, packageVersion, changes, deps, runtime, model, writeScope, cost }: ReviseOptions) {
  if (changes.trim() === '') {
    throw refused({
      code: 'changes_missing',
      message: 'factory revise needs --changes.',
      where: '--changes',
      next: 'Pass the change text, for example `factory revise FE-123 --changes "..."`.',
    });
  }
  const opened = openTicketRun({ command: 'revise', ticket, cwd, packageVersion, deps });
  try {
    const { env, repo, runId, flow, log, reader, markdown, pack } = opened;
    const context = { env, deps: opened.deps, log, reader };
    const config = loadConfig({ env, repoPath: opened.checkout }).config;
    const planner = plannerModel({ config, model });
    const bindings = plannerBindings({ env, deps: opened.deps, config, flow, log, runtime, writeScope, cost });
    if (!enterLoop(context, runId, 'revision').allowed) {
      throw new FactoryError({
        code: 'revision_limit',
        message: `Run ${runId} of ${ticket} has used its 2 revisions, so it is needs_human. Nothing was revised.`,
        where: 'loop (revision)',
        next: `Check the run with \`factory status ${ticket}\`.`,
        nextCommand: `factory status ${ticket}`,
        exitCode: EXIT_CODES.needsAttention,
      });
    }
    const outcome = await runPlan({
      ...context,
      runtime: bindings.runtime,
      runId,
      worktree: requireRecordedWorktree(reader, runId, ticket),
      model: planner,
      writeScope: bindings.writeScope,
      packPath: pack.path,
      criteria: pack.criteria,
      protectedGlobs: pack.protectedGlobs,
      riskTiers: config.risk_tiers,
      cost: bindings.cost,
      revise: { changes, markdown },
    });
    if (outcome.error !== undefined) {
      throw new FactoryError({
        code: 'plan_invalid',
        message: outcome.error,
        where: 'plan.md',
        next: `Read the error, then run \`factory revise ${ticket} --changes "..."\` again.`,
        nextCommand: `factory status ${ticket}`,
        exitCode: EXIT_CODES.needsAttention,
      });
    }
    if (outcome.status !== 'awaiting_approval') {
      throw new FactoryError({
        code: outcome.status === 'breach' ? 'plan_breach' : 'plan_stopped',
        message: `The plan step for ${ticket} stopped as ${outcome.status}.`,
        where: 'plan',
        next: `Check the run with \`factory status ${ticket}\`.`,
        nextCommand: `factory status ${ticket}`,
        exitCode: outcome.status === 'breach' ? EXIT_CODES.breach : EXIT_CODES.needsAttention,
      });
    }
    voidApproval({ env, repo, ticket });
    const revised = readFileSync(join(runFolderPath(env, repo, ticket), 'plan.md'), 'utf8');
    const questions = outcome.questions ?? [];
    const commandResult = {
      message: prependUpgradeWarnings(opened.log.upgradeWarnings, [
        `Revised ${ticket} (run ${runId}); it is awaiting_approval. The previous approval no longer matches.`,
        planTextDiff(markdown, revised),
        ...questions,
      ].join('\n')),
      data: { run_id: runId, ticket, repo, status: outcome.status, open_questions: questions },
    };
    return questions.length === 0 ? { ...commandResult, nextCommand: `factory approve ${ticket}` } : commandResult;
  } finally {
    opened.close();
  }
}

/** `factory revise <ticket> --changes "<text>"`: reruns the planner on the current plan and voids its approval. */
export function createReviseCommand(options: ReviseCommandOptions = {}): CommandDef {
  return {
    description: 'Revise the current plan.md and void its approval.',
    options: { changes: { type: 'string' } },
    positionals: ['ticket'],
    run: ({ positionals, values, cwd, packageVersion }) =>
      runRevise({
        ...options,
        ticket: positionals[0] ?? '',
        cwd,
        packageVersion,
        changes: jsonText.safeParse(values.changes).data ?? '',
      }),
  };
}

export const reviseCommand: CommandDef = createReviseCommand();
