import { z } from 'zod';

import type { CostOptions } from '../cost/types.js';
import { parseTicketKey } from '../platform/ticket-key.js';
import { readReferences } from '../refine/references.js';
import { enterRefine } from '../run/refine.js';
import { ticketEnterOptions, type PlanCommandOptions } from './plan.js';
import type { CommandDef } from './router.js';

/** `factory refine <ticket>`: flow C. Questions an unclear ticket once and writes only to the run folder. */
export function createRefineCommand(options: PlanCommandOptions & { cost?: CostOptions } = {}): CommandDef {
  return {
    description: 'Refine an unclear ticket: answer what the repo can, list the open questions.',
    positionals: ['ticket'],
    options: { ref: { type: 'string', multiple: true } },
    run: ({ positionals, values, cwd, packageVersion }) => {
      const ticket = parseTicketKey(positionals[0] ?? '', 'factory refine FE-123');
      // Read before a run starts, so a bad path costs nothing.
      const references = readReferences(cwd, z.array(z.string()).parse(values.ref ?? []));
      const enter = ticketEnterOptions(options, { command: 'refine', ticket, evidence: undefined, mockup: undefined, cwd, packageVersion });
      return enterRefine({ ...enter, references });
    },
  };
}

export const refineCommand: CommandDef = createRefineCommand();
