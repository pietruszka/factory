import type { CostOptions } from '../cost/types.js';
import type { GateRunner } from '../gates/gate.js';
import { parseTicketKey } from '../platform/ticket-key.js';
import type { CodeHost } from '../ports/code-host.js';
import { videoCheck } from '../ports/browser-session.js';
import type { UiPorts } from '../ports/ui-browser.js';
import { enterTicket } from '../run/enter.js';
import type { CommandRunner } from '../worktree/install.js';
import { ticketEnterOptions, type PlanCommandOptions } from './plan.js';
import type { CommandDef } from './router.js';

export interface RunCommandOptions extends PlanCommandOptions {
  /** Runs the repo's install command. Without it the command goes through the shell. */
  installRun?: CommandRunner;
  /** Runs one gate command. Without it the command goes through the shell with a timeout. */
  gateRun?: GateRunner;
  /** The dev server and browser of the mockup verifier. Without it: a real process and the installed Chrome. */
  ui?: UiPorts;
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
    options: { evidence: { type: 'string' }, mockup: { type: 'string' } },
    run: async ({ positionals, values, cwd, packageVersion }) => {
      const ticket = parseTicketKey(positionals[0] ?? '', 'factory run FE-123');
      const { evidence, mockup } = values;
      return enterTicket(ticketEnterOptions(options, { command: 'run', ticket, evidence, mockup, cwd, packageVersion }));
    },
  };
}

export const runCommand: CommandDef = createRunCommand({ pages: videoCheck });
