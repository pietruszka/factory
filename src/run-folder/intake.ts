import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

import type { Config } from '../config/schema.js';
import { FactoryError } from '../platform/errors.js';
import type { TicketKey } from '../platform/ticket-key.js';
import type { PlanEvidence } from '../plan/contract.js';
import type { Ticket, TicketSource } from '../ports/ticket-source.js';
import { collectSecretValues, redactText } from '../redaction/redact.js';
import { sha256Of, type EvidenceInput } from './evidence-input.js';
import { writeSecureFile } from './files.js';
import { openRunFolder } from './folder.js';
import type { MockupInput } from './mockup-input.js';

type Viewport = NonNullable<Config['ui']>['viewports'][number];

export interface IntakeTicketOptions {
  env: NodeJS.ProcessEnv;
  repo: string;
  ticket: TicketKey;
  /** The run's key when it is not the ticket, so it names the run folder: the PR URL of a review. */
  runKey?: string;
  runId: string;
  source: TicketSource;
  /** Copied, redacted, to `evidence/input/`. */
  evidence?: EvidenceInput | undefined;
  /** Copied byte for byte to `context/mockup.png`. */
  mockup?: MockupInput | undefined;
  /** The `ui.viewports` entries of the repo config, to name the mockup's size. */
  viewports?: readonly Viewport[] | undefined;
}

interface ReadTicketSnapshotOptions {
  env: NodeJS.ProcessEnv;
  repo: string;
  ticket: string;
  runId: string;
}

// Not strict: a key another version wrote is dropped.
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
  hash: z.object({ algorithm: z.string().optional(), digest: z.string() }),
  /** `sha256` is of the file the person gave, `copy_sha256` of the redacted copy the prompts name. */
  evidence: z.object({ name: z.string(), path: z.string(), sha256: z.string(), copy_sha256: z.string() }).optional(),
  /** `viewport` is the name of the `ui.viewports` entry of that size, absent when no entry has it. */
  mockup: z
    .object({ path: z.string(), sha256: z.string(), width: z.number(), height: z.number(), viewport: z.string().optional() })
    .optional(),
});

type TicketSnapshot = z.infer<typeof ticketSnapshotSchema>;

/** The start of the evidence that goes into a prompt. The whole prompt is one process argument, so it stays short. */
const EXCERPT_LENGTH = 4000;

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
}: ReadTicketSnapshotOptions): TicketSnapshot | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(openRunFolder(env, { repo, ticket }).run(runId).ticket.path, 'utf8'));
  } catch {
    return undefined;
  }
  return ticketSnapshotSchema.safeParse(raw).data;
}

const evidenceCopy = ({ env, repo, ticket, runId }: ReadTicketSnapshotOptions, name: string): string =>
  join(openRunFolder(env, { repo, ticket }).run(runId).evidenceInput.dir, name);

function readBytes(path: string): Buffer | undefined {
  try {
    return readFileSync(path);
  } catch {
    return undefined;
  }
}

/** The evidence of a run as its prompts name it, or undefined when the run has none. */
export function evidenceOf(ids: ReadTicketSnapshotOptions): PlanEvidence | undefined {
  const stored = readTicketSnapshot(ids)?.evidence;
  if (stored === undefined) return undefined;
  const path = evidenceCopy(ids, stored.name);
  return { name: stored.name, path, excerpt: readBytes(path)?.toString('utf8').slice(0, EXCERPT_LENGTH) ?? '' };
}

/** True when the run folder copy was edited or removed, or the person's file (`given` now, else `path`) differs. */
function inputChanged(path: string, sha256: string, given: string | undefined, copy: string, copySha256: string): boolean {
  const digest = (file: string): string | undefined => {
    const bytes = readBytes(file);
    return bytes && sha256Of(bytes);
  };
  // A person's file that is gone is not a change.
  return (given ?? digest(path) ?? sha256) !== sha256 || digest(copy) !== copySha256;
}

/** True when the evidence is no longer what the plan was made from. */
export function evidenceChanged(
  ids: ReadTicketSnapshotOptions,
  stored: TicketSnapshot['evidence'],
  given: EvidenceInput | undefined,
): boolean {
  if (stored === undefined) return given !== undefined;
  return inputChanged(stored.path, stored.sha256, given?.sha256, evidenceCopy(ids, stored.name), stored.copy_sha256);
}

/** True when the mockup is no longer the one the plan was approved with. */
export function mockupChanged(
  { env, repo, ticket, runId }: ReadTicketSnapshotOptions,
  stored: TicketSnapshot['mockup'],
  given: MockupInput | undefined,
): boolean {
  if (stored === undefined) return given !== undefined;
  const copy = openRunFolder(env, { repo, ticket }).run(runId).mockup.path;
  return inputChanged(stored.path, stored.sha256, given?.sha256, copy, stored.sha256);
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
 * With `evidence`, also writes its redacted copy and records both digests.
 * With `mockup`, also copies it and records its digest, pixel size and matching viewport name.
 * Returns the path.
 */
export async function intakeTicket(options: IntakeTicketOptions): Promise<string> {
  const { env, repo, ticket, runId, source, evidence } = options;
  const folder = openRunFolder(env, { repo, ticket: options.runKey ?? ticket });
  folder.require();
  const path = folder.run(runId).ticket.path;
  const fetched = await source.fetchTicket(ticket);
  const snapshot: TicketSnapshot = { ticket: fetched, hash: { algorithm: 'sha256', digest: countedDigest(fetched) } };
  if (evidence !== undefined) {
    const { name, path: from, sha256 } = evidence;
    const text = redactText(evidence.text, collectSecretValues(env));
    writeSecureFile(evidenceCopy(options, name), text);
    snapshot.evidence = { name, path: from, sha256, copy_sha256: sha256Of(text) };
  }
  if (options.mockup !== undefined) {
    const { path: from, bytes, sha256, width, height } = options.mockup;
    writeSecureFile(folder.run(runId).mockup.path, bytes);
    const viewport = options.viewports?.find((entry) => entry.width === width && entry.height === height)?.name;
    snapshot.mockup = { path: from, sha256, width, height };
    if (viewport !== undefined) snapshot.mockup.viewport = viewport;
  }
  writeSecureFile(path, `${JSON.stringify(snapshot, null, 2)}\n`);
  return path;
}
