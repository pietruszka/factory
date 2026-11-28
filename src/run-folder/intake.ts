import { createHash } from 'node:crypto';
import { join } from 'node:path';

import { FactoryError } from '../platform/errors.js';
import type { Ticket, TicketSource } from '../ports/ticket-source.js';
import { existingRunFolder, writeSecureFile } from './files.js';

export interface IntakeTicketOptions {
  env: NodeJS.ProcessEnv;
  repo: string;
  ticket: string;
  source: TicketSource;
}

/** Hashes the counted fields only: sorted keys, no whitespace, strings untouched (as `canonicalJson` in config). */
function countedDigest(t: { summary: string; description: string; acceptanceCriteria: string; status: string }): string {
  const { summary, description, acceptanceCriteria, status } = t;
  const entries = Object.entries({ acceptanceCriteria, description, status, summary })
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`);
  return createHash('sha256').update(`{${entries.join(',')}}`, 'utf8').digest('hex');
}

/** Refuses (exit 2) when the counted fields of `ticket` no longer hash to the snapshot digest. */
export function assertTicketUnchanged(snapshot: { hash: { digest: string } }, ticket: Ticket): void {
  if (countedDigest(ticket) === snapshot.hash.digest) return;
  // `refused()` cannot carry `nextCommand`, so build the exit-2 error directly.
  throw new FactoryError({
    code: 'ticket_changed',
    message: `Ticket changed since the snapshot. Re-plan with factory plan ${ticket.key}.`,
    where: 'ticket.json',
    next: `Re-plan with factory plan ${ticket.key}.`,
    nextCommand: `factory plan ${ticket.key}`,
    exitCode: 2,
  });
}

/**
 * Fetches the ticket and writes `ticket.json` (mode 0600) into the existing run folder:
 * the full ticket plus a sha256 of `summary`, `description`, `acceptanceCriteria` and `status`.
 * Returns the path.
 */
export async function intakeTicket(options: IntakeTicketOptions): Promise<string> {
  const { env, repo, ticket, source } = options;
  const folder = existingRunFolder(env, repo, ticket);
  const fetched = await source.fetchTicket(ticket);
  const path = join(folder, 'ticket.json');
  const snapshot = { ticket: fetched, hash: { algorithm: 'sha256', digest: countedDigest(fetched) } };
  writeSecureFile(path, `${JSON.stringify(snapshot, null, 2)}\n`);
  return path;
}
