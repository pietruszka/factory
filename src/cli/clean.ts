import { prependUpgradeWarnings } from '../event-log/open.js';
import { createSystemDeps, type Deps } from '../platform/deps.js';
import { openSession } from '../session/session.js';
import type { CodeHost } from '../ports/code-host.js';
import { createGhCodeHost } from '../ports/gh-code-host.js';
import type { RunCommand } from '../ports/run-command.js';
import { applyClean, type RetentionResult } from '../retention/clean.js';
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

const EMPTY: RetentionResult = { worktrees_removed: [], worktrees_skipped: [] };

const section = (title: string, lines: string[]): string[] => (lines.length === 0 ? [] : [title, ...lines.map((line) => `  ${line}`)]);

function render(result: RetentionResult, disk: string): string {
  const { worktrees_removed, worktrees_skipped } = result;
  const lines = [
    ...section('Removed worktrees:', worktrees_removed.map((entry) => `${entry.run_id}  ${entry.path}`)),
    ...section(
      'Skipped worktrees:',
      worktrees_skipped.flatMap((entry) => [`${entry.run_id}  ${entry.path}`, `  ${entry.reason}`, `  Next: ${entry.next}`]),
    ),
  ];
  return [...(worktrees_removed.length === 0 ? ['Nothing to clean.'] : []), ...lines, disk].join('\n');
}

/**
 * `factory clean`: removes eligible worktrees (merged, abandoned, or a `breach` / `refused` run with
 * `ended_at`), then prints what it removed and the disk use per area. There is no age wait. Run folders
 * stay. A shared path a newer run still needs is left, and so is the worktree of a run still in a phase.
 * Starts no agent and deletes no event row. A home with no event log has nothing to clean and is not created.
 */
export function createCleanCommand(options: Partial<CleanCommandOptions> = {}): CommandDef {
  return {
    description: 'Remove eligible worktrees and print disk use.',
    skipGitCheck: true,
    run: async ({ packageVersion }) => {
      const env = process.env;
      let result = EMPTY;
      let warnings: readonly string[] = [];
      const deps = options.deps ?? createSystemDeps();
      const session = openSession({ env, deps, factoryVersion: packageVersion });
      if (session !== undefined) {
        try {
          warnings = session.log.upgradeWarnings;
          const codeHost = options.codeHost ?? createGhCodeHost({ run: options.run });
          result = await applyClean({ env, deps, log: session.log, reader: session.reader, codeHost });
        } finally {
          session.close();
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
