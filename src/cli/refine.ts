import type { CostOptions } from '../cost/types.js';
import { parseTicketKey } from '../platform/ticket-key.js';
import { enterRefine } from '../run/refine.js';
import { ticketEnterOptions, type PlanCommandOptions } from './plan.js';
import type { CommandDef } from './router.js';

/** `factory refine <ticket>`: flow C. Questions an unclear ticket once and writes only to the run folder. */
export function createRefineCommand(options: PlanCommandOptions & { cost?: CostOptions } = {}): CommandDef {
  return {
    description: 'Refine an unclear ticket: answer what the repo can, list the open questions.',
    positionals: ['ticket'],
    run: ({ positionals, cwd, packageVersion }) => {
      const ticket = parseTicketKey(positionals[0] ?? '', 'factory refine FE-123');
      return enterRefine(ticketEnterOptions(options, { command: 'refine', ticket, evidence: undefined, mockup: undefined, cwd, packageVersion }));
    },
  };
}

export const refineCommand: CommandDef = createRefineCommand();
