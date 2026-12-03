import type { CostOptions } from '../cost/types.js';
import type { GateRunner } from '../gates/gate.js';
import { refused } from '../platform/errors.js';
import type { CodeHost } from '../ports/code-host.js';
import { isSlug } from '../run-folder/path.js';
import { enterTicket } from '../run/enter.js';
import type { CommandRunner } from '../worktree/install.js';
import { ticketEnterOptions, type PlanCommandOptions } from './plan.js';
import type { CommandDef } from './router.js';

export interface RunCommandOptions extends PlanCommandOptions {
  /** Runs the repo's install command. Without it the command goes through the shell. */
  installRun?: CommandRunner;
  /** Runs one gate command. Without it the command goes through the shell with a timeout. */
  gateRun?: GateRunner;
  /** For a test; production uses the flow's caps from the config. */
  cost?: CostOptions;
  /** Pushes and opens the draft pull request. Without it the command goes through gh. */
  codeHost?: CodeHost;
}

/** `factory run <ticket>`: plans a ticket that has no run, or builds it once the plan is approved and the ticket is unchanged. */
export function createRunCommand(options: RunCommandOptions = {}): CommandDef {
  return {
    description: 'Plan a ticket, or build it once the plan is approved and the ticket is unchanged.',
    positionals: ['ticket'],
    run: async ({ positionals, cwd, packageVersion }) => {
      const ticket = positionals[0] ?? '';
      if (!isSlug(ticket)) {
        throw refused({
          code: 'ticket_invalid',
          message: `The ticket "${ticket}" is not a valid ticket key. Use letters, digits, ".", "_" or "-" only.`,
          where: 'ticket',
          next: 'Pass the ticket key, for example `factory run FE-123`.',
        });
      }
      return enterTicket(ticketEnterOptions(options, { command: 'run', ticket, cwd, packageVersion }));
    },
  };
}

export const runCommand: CommandDef = createRunCommand();
