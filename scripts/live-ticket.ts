import { pathToFileURL } from 'node:url';

import { assertLive } from '../src/dev/live-guard.js';
import { parseTicketKey } from '../src/platform/ticket-key.js';
import { createAcliTicketSource } from '../src/ports/acli-ticket-source.js';
import { runCommand, type RunCommand } from '../src/ports/run-command.js';
import type { Ticket } from '../src/ports/ticket-source.js';

export interface LiveTicketOptions {
  env: NodeJS.ProcessEnv;
  run: RunCommand;
  stdout: (text: string) => void;
}

/** One line per ticket: counts and short fields only, never the description or criteria text. */
function shape(ticket: Ticket): string {
  const summary = ticket.summary.replace(/\s*\n\s*/g, ' ');
  return `key=${ticket.key} status=${ticket.status} summary=${summary} description=${ticket.description.length} acceptanceCriteria=${ticket.acceptanceCriteria.length} links=${ticket.links?.length ?? 0}`;
}

/** Reads one real ticket twice through acli and reports whether the two reads match. Returns the exit code. */
export async function liveTicketCheck({ env, run, stdout }: LiveTicketOptions): Promise<number> {
  assertLive(env);
  const raw = env.FACTORY_LIVE_TICKET;
  if (!raw) {
    throw new Error('Set FACTORY_LIVE_TICKET to one Jira key.');
  }
  const key = parseTicketKey(raw, 'factory plan FE-123');
  const source = createAcliTicketSource({ run });
  const first = await source.fetchTicket(key);
  const second = await source.fetchTicket(key);
  const identical = JSON.stringify(first) === JSON.stringify(second);
  stdout(`identical=${identical ? 'yes' : 'no'}\n`);
  stdout(`${shape(first)}\n`);
  if (!identical) {
    stdout(`${shape(second)}\n`);
  }
  return identical ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await liveTicketCheck({ env: process.env, run: runCommand, stdout: (text) => process.stdout.write(text) });
}
