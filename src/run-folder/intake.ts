import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

import { FactoryError } from '../platform/errors.js';
import type { TicketKey } from '../platform/ticket-key.js';
import type { Ticket, TicketSource } from '../ports/ticket-source.js';
import { writeSecureFile } from './files.js';
import { openRunFolder } from './folder.js';

export interface IntakeTicketOptions {
  env: NodeJS.ProcessEnv;
  repo: string;
  ticket: TicketKey;
  runId: string;
  source: TicketSource;
}

interface ReadTicketSnapshotOptions {
  env: NodeJS.ProcessEnv;
  repo: string;
  ticket: string;
  runId: string;
}

// Not strict: `intakeTicket` also writes `hash.algorithm`.
const ticketSnapshotSchema = z.object({
  ticket: z.object({
    key: z.string(),
    summary: z.string(),
    description: z.string(),
    acceptanceCriteria: z.string(),
    status: z.string(),
    labels: z.array(z.string()).optional(),
    links: z.array(z.string()).optional(),
  }),
  hash: z.object({ digest: z.string() }),
});

/** The four fields `countedDigest` hashes. */
const COUNTED_FIELDS = ['summary', 'description', 'acceptanceCriteria', 'status'] as const;

/** Names of the counted fields that differ between the stored and the fresh ticket. */
export function changedTicketFields(stored: Ticket, fresh: Ticket): string[] {
  return COUNTED_FIELDS.filter((field) => stored[field] !== fresh[field]);
}

/** The stored ticket and its digest from `ticket.json`, or undefined when the file is absent, not JSON, or not that shape. */
export function readTicketSnapshot({
  env,
  repo,
  ticket,
  runId,
}: ReadTicketSnapshotOptions): { ticket: Ticket; hash: { digest: string } } | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(openRunFolder(env, { repo, ticket }).run(runId).ticket.path, 'utf8'));
  } catch {
    return undefined;
  }
  return ticketSnapshotSchema.safeParse(raw).data;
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
  const { env, repo, ticket, runId, source } = options;
  openRunFolder(env, { repo, ticket }).require();
  const path = openRunFolder(env, { repo, ticket }).run(runId).ticket.path;
  const fetched = await source.fetchTicket(ticket);
  const snapshot = { ticket: fetched, hash: { algorithm: 'sha256', digest: countedDigest(fetched) } };
  writeSecureFile(path, `${JSON.stringify(snapshot, null, 2)}\n`);
  return path;
}
