import { readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import { refused } from '../platform/errors.js';
import { openRunFolder } from '../run-folder/folder.js';
import { writeSecureFile } from '../run-folder/files.js';
import { approvalHash } from '../run-folder/progress.js';

interface RecordApprovalOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  log: EventLog;
  repo: string;
  ticket: string;
  runId: string;
  markdown: string;
  approver: string;
  client: string;
}

interface ApprovalCurrentOptions {
  env: NodeJS.ProcessEnv;
  reader: EventLogReadOnly;
  repo: string;
  ticket: string;
  runId: string;
}

interface VoidApprovalOptions {
  env: NodeJS.ProcessEnv;
  repo: string;
  ticket: string;
}

const APPROVED_FILE = 'plan.approved';

export interface ApprovalFacts {
  hash: string;
  approver: string;
  client: string;
  approved_at: string;
}

const approvedFileSchema = z.strictObject({
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  approver: z.string(),
  client: z.string(),
  approved_at: z.string(),
});

function isEnoent(error: NodeJS.ErrnoException): boolean {
  return error.code === 'ENOENT';
}

const readText = (path: string): string | undefined => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
};

/** The fields of `plan.approved`, or undefined when the file is absent or is not the four-line record. */
function parseApprovedFile(path: string): ApprovalFacts | undefined {
  const text = readText(path);
  if (text === undefined) return undefined;
  const fields: Record<string, string> = {};
  for (const line of text.split('\n').filter((each) => each !== '')) {
    const at = line.indexOf(': ');
    const key = line.slice(0, at);
    if (at === -1 || key in fields) return undefined;
    fields[key] = line.slice(at + 2);
  }
  return approvedFileSchema.safeParse(fields).data;
}

/** The four fields of `plan.approved`, or null when the file is absent or is not that record. */
export function readApprovalFacts(path: string): ApprovalFacts | null {
  return parseApprovedFile(path) ?? null;
}

/** Same rule as the run's approval check, with the file and the rows already read. */
export function approvalCurrencyOf(input: {
  planHash: string | null;
  file: ApprovalFacts | null;
  rows: readonly { hash: string }[];
}): 'current' | 'missing' | 'stale' {
  const { planHash, file, rows } = input;
  if (file === null && rows.length === 0) return 'missing';
  if (file === null || planHash === null || file.hash !== planHash) return 'stale';
  return rows.some((row) => row.hash === file.hash) ? 'current' : 'stale';
}

function approvalCurrency({ env, reader, repo, ticket, runId }: ApprovalCurrentOptions): 'current' | 'missing' | 'stale' {
  const folder = openRunFolder(env, { repo, ticket });
  const file = readApprovalFacts(join(folder.path, APPROVED_FILE));
  const rows = reader.query('SELECT plan_hash FROM approvals WHERE run_id = ?', runId).map((row) => ({
    hash: z.string().safeParse(row.plan_hash).data ?? '',
  }));
  const markdown = folder.plan.read();
  return approvalCurrencyOf({
    planHash: markdown === undefined ? null : approvalHash(markdown),
    file,
    rows,
  });
}

/**
 * Records an approval of `markdown`: one `approvals` row, then `plan.approved` in the run folder. The one
 * writer of both, so the row and the file always carry the same hash and time.
 */
export function recordApproval({
  env,
  deps,
  log,
  repo,
  ticket,
  runId,
  markdown,
  approver,
  client,
}: RecordApprovalOptions) {
  const planHash = approvalHash(markdown);
  const approvedAt = deps.toIso(deps.now());
  log.appendApproval({
    run_id: runId,
    plan_hash: planHash,
    hash_algo: 'sha256',
    approver,
    client,
    approved_at: approvedAt,
  });
  writeSecureFile(
    join(openRunFolder(env, { repo, ticket }).path, APPROVED_FILE),
    `hash: ${planHash}\napprover: ${approver}\nclient: ${client}\napproved_at: ${approvedAt}\n`,
  );
  return { planHash };
}

/** True when `plan.approved` and an `approvals` row both hold the hash of the current `plan.md`. */
export function approvalIsCurrent(options: ApprovalCurrentOptions): boolean {
  return approvalCurrency(options) === 'current';
}

/** Refuses (exit 2) a run whose approval is missing, or does not match the current `plan.md`. */
export function assertApprovalCurrent(options: ApprovalCurrentOptions): void {
  const { runId, ticket } = options;
  const currency = approvalCurrency(options);
  if (currency === 'missing') {
    throw refused({
      code: 'approval_missing',
      message: `Run ${runId} has no recorded approval, so it cannot start building.`,
      where: `approvals (${runId})`,
      next: 'Record an approval for the run, then build again.',
    });
  }
  if (currency === 'stale') {
    throw refused({
      code: 'plan_changed_since_approval',
      message: `Run ${runId} is not approved for the current plan.md, so it cannot start building.`,
      where: 'plan.md',
      next: `Approve the current plan with \`factory approve ${ticket}\`.`,
      nextCommand: `factory approve ${ticket}`,
    });
  }
}

/** Removes `plan.approved`. The `approvals` row stays; a missing file is fine. */
export function voidApproval({ env, repo, ticket }: VoidApprovalOptions): void {
  try {
    unlinkSync(join(openRunFolder(env, { repo, ticket }).path, APPROVED_FILE));
  } catch (error) {
    if (!(error instanceof Error && isEnoent(error))) throw error;
  }
}
