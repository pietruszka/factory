import { existsSync } from 'node:fs';

import { openEventLog, openEventLogReadOnly, prependUpgradeWarnings } from '../event-log/open.js';
import { createSystemDeps, type Deps } from '../platform/deps.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import type { CodeHost } from '../ports/code-host.js';
import { createGhCodeHost } from '../ports/gh-code-host.js';
import type { RunCommand } from '../ports/run-command.js';
import { applyRetention, type RetentionResult } from '../retention/clean.js';
import { diskReport, measureDiskUse, renderDisk, type MeasureDisk } from '../retention/disk-usage.js';
import type { CommandDef } from './router.js';

/** What a test can inject into the command; the rest comes from the real system. */
export interface CleanCommandOptions {
  deps: Deps;
  codeHost: CodeHost;
  /** The gh adapter's runner. Ignored when `codeHost` is set, so a test can avoid starting gh. */
  run: RunCommand;
  measureDisk: MeasureDisk;
}

const EMPTY: RetentionResult = { worktrees_removed: [], worktrees_skipped: [], artifacts_deleted: [] };

const section = (title: string, lines: string[]): string[] => (lines.length === 0 ? [] : [title, ...lines.map((line) => `  ${line}`)]);

function render(result: RetentionResult, disk: string): string {
  const { worktrees_removed, worktrees_skipped, artifacts_deleted } = result;
  const lines = [
    ...section('Removed worktrees:', worktrees_removed.map((entry) => `${entry.run_id}  ${entry.path}`)),
    ...section(
      'Skipped worktrees:',
      worktrees_skipped.flatMap((entry) => [`${entry.run_id}  ${entry.path}`, `  ${entry.reason}`, `  Next: ${entry.next}`]),
    ),
    ...section('Deleted artifacts:', artifacts_deleted.map((entry) => `${entry.run_id}  ${entry.paths.length} file(s): ${entry.paths.join(', ')}`)),
  ];
  return [...(worktrees_removed.length + artifacts_deleted.length === 0 ? ['Nothing to clean.'] : []), ...lines, disk].join('\n');
}

/**
 * `factory clean`: applies the retention policy to every run in the event log (worktrees 7 days after a merge or
 * an abandon, artifacts 30 days after the run ended), then prints what it removed and the disk use per area.
 * A shared path a newer run still needs is left, and so is the folder and worktree of a run still in a phase.
 * Starts no agent and deletes no event row. A home with no event log has nothing to clean and is not created.
 */
export function createCleanCommand(options: Partial<CleanCommandOptions> = {}): CommandDef {
  return {
    description: 'Delete old worktrees and run artifacts by the retention policy.',
    skipGitCheck: true,
    run: async ({ packageVersion }) => {
      const env = process.env;
      let result = EMPTY;
      let warnings: readonly string[] = [];
      if (existsSync(resolveFactoryPaths(env).dbPath)) {
        const deps = options.deps ?? createSystemDeps();
        const log = openEventLog({ env, deps, factoryVersion: packageVersion });
        const reader = openEventLogReadOnly({ env });
        try {
          warnings = log.upgradeWarnings;
          const codeHost = options.codeHost ?? createGhCodeHost({ run: options.run });
          result = await applyRetention({ env, deps, log, reader, codeHost });
        } finally {
          log.close();
          reader.close();
        }
      }
      const disk = diskReport((options.measureDisk ?? measureDiskUse)(env));
      return {
        message: prependUpgradeWarnings(warnings, render(result, renderDisk(disk))),
        data: { schema_version: 1, ...result, disk },
      };
    },
  };
}

export const cleanCommand: CommandDef = createCleanCommand();
