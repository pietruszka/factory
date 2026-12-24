import { readFileSync, unlinkSync } from 'node:fs';
import type { SQLOutputValue } from 'node:sqlite';
import { z } from 'zod';

import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import { FactoryError, refused } from '../platform/errors.js';
import { openRunFolder, type RunScopedFolder } from '../run-folder/folder.js';
import { writeSecureFile } from '../run-folder/files.js';
import { approvalHash } from '../run-folder/progress.js';
import type { Run } from '../session/run.js';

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
  runId: string;
}

export interface ApprovalFacts {
  hash: string;
  approver: string;
  client: string;
  approved_at: string;
}

export interface ApprovalRow {
  hash: string;
  plan_hash: string | null;
  approver: string | null;
  client: string | null;
  approved_at: string | null;
}

export interface PlanApprovalView {
  currency(): 'current' | 'missing' | 'stale';
  isCurrent(): boolean;
  assertCurrent(): void;
  readonly planHash: string | null;
  readonly approver: string | null;
  readonly client: string | null;
  readonly approvedAt: string | null;
  readonly file: ApprovalFacts | null;
  readonly rows: readonly ApprovalRow[];
  /** True when some `approvals.plan_hash` equals `approvalHash` of the current `plan.md`. The file is not required. */
  hashMatches(): boolean;
  /** Latest row whose hash is the current `plan.md` and whose `approved_at` is set. The file is not required. */
  matchingRow(): ApprovalRow | null;
}

export interface PlanApproval extends PlanApprovalView {
  record(input: { approver: string; client: string }): { planHash: string };
  void(): void;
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

/** The fields of `plan.approved`, or undefined when the text is absent or is not the four-line record. */
function parseApprovedText(text: string | undefined): ApprovalFacts | undefined {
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

function parseApprovedFile(path: string): ApprovalFacts | undefined {
  try {
    return parseApprovedText(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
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

function folderOf(env: NodeJS.ProcessEnv, repo: string, ticket: string, runId: string): RunScopedFolder | undefined {
  try {
    return openRunFolder(env, { repo, ticket }).run(runId);
  } catch (error) {
    if (error instanceof FactoryError) return undefined;
    throw error;
  }
}

function textOrNull(value: SQLOutputValue | undefined): string | null {
  const parsed = z.string().safeParse(value);
  return parsed.success ? parsed.data : null;
}

function approvalRows(reader: EventLogReadOnly, runId: string): ApprovalRow[] {
  return reader.query(
    `SELECT plan_hash, approver, client, approved_at FROM approvals WHERE run_id = ? ORDER BY id`,
    runId,
  ).map((row) => ({
    hash: z.string().safeParse(row.plan_hash).data ?? '',
    plan_hash: textOrNull(row.plan_hash),
    approver: textOrNull(row.approver),
    client: textOrNull(row.client),
    approved_at: textOrNull(row.approved_at),
  }));
}

interface Snapshot {
  planHash: string | null;
  file: ApprovalFacts | null;
  rows: ApprovalRow[];
  currency: 'current' | 'missing' | 'stale';
}

function snapshot(options: ApprovalCurrentOptions): Snapshot {
  const folder = folderOf(options.env, options.repo, options.ticket, options.runId);
  const markdown = folder?.plan.read();
  const planHash = markdown === undefined ? null : approvalHash(markdown);
  const file = folder === undefined ? null : readApprovalFacts(folder.planApproved.path);
  const rows = approvalRows(options.reader, options.runId);
  return {
    planHash,
    file,
    rows,
    currency: approvalCurrencyOf({ planHash, file, rows }),
  };
}

function matchingOf(snap: Snapshot): ApprovalRow | null {
  if (snap.planHash === null) return null;
  for (let index = snap.rows.length - 1; index >= 0; index -= 1) {
    const row = snap.rows[index];
    if (row !== undefined && row.hash === snap.planHash && row.approved_at !== null) return row;
  }
  return null;
}

function identityOf(snap: Snapshot) {
  const matching = matchingOf(snap);
  if (snap.currency === 'current') {
    return {
      approver: matching?.approver ?? snap.file?.approver ?? null,
      client: matching?.client ?? snap.file?.client ?? null,
      approvedAt: matching?.approved_at ?? snap.file?.approved_at ?? null,
    };
  }
  return {
    approver: matching?.approver ?? null,
    client: matching?.client ?? null,
    approvedAt: matching?.approved_at ?? null,
  };
}

function refuseIfNotCurrent(options: ApprovalCurrentOptions, currency: 'current' | 'missing' | 'stale'): void {
  const { runId, ticket } = options;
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

function planHashOf(options: ApprovalCurrentOptions): string | null {
  const markdown = folderOf(options.env, options.repo, options.ticket, options.runId)?.plan.read();
  return markdown === undefined ? null : approvalHash(markdown);
}

function fileOf(options: ApprovalCurrentOptions): ApprovalFacts | null {
  const folder = folderOf(options.env, options.repo, options.ticket, options.runId);
  return folder === undefined ? null : readApprovalFacts(folder.planApproved.path);
}

function viewOf(options: ApprovalCurrentOptions): PlanApprovalView {
  const read = (): Snapshot => snapshot(options);
  return {
    currency() {
      return read().currency;
    },
    isCurrent() {
      return read().currency === 'current';
    },
    assertCurrent() {
      refuseIfNotCurrent(options, read().currency);
    },
    get planHash() {
      return planHashOf(options);
    },
    get approver() {
      return identityOf(read()).approver;
    },
    get client() {
      return identityOf(read()).client;
    },
    get approvedAt() {
      return identityOf(read()).approvedAt;
    },
    get file() {
      return fileOf(options);
    },
    get rows() {
      return approvalRows(options.reader, options.runId);
    },
    hashMatches() {
      const planHash = planHashOf(options);
      return planHash !== null && approvalRows(options.reader, options.runId).some((row) => row.hash === planHash);
    },
    matchingRow() {
      return matchingOf({
        planHash: planHashOf(options),
        file: null,
        rows: approvalRows(options.reader, options.runId),
        currency: 'missing',
      });
    },
  };
}

function writeRecord(options: RecordApprovalOptions) {
  const planHash = approvalHash(options.markdown);
  const approvedAt = options.deps.toIso(options.deps.now());
  options.log.appendApproval({
    run_id: options.runId,
    plan_hash: planHash,
    hash_algo: 'sha256',
    approver: options.approver,
    client: options.client,
    approved_at: approvedAt,
  });
  writeSecureFile(
    openRunFolder(options.env, { repo: options.repo, ticket: options.ticket }).run(options.runId).planApproved.path,
    `hash: ${planHash}\napprover: ${options.approver}\nclient: ${options.client}\napproved_at: ${approvedAt}\n`,
  );
  return { planHash };
}

function removeApprovedFile(env: NodeJS.ProcessEnv, repo: string, ticket: string, runId: string): void {
  try {
    unlinkSync(openRunFolder(env, { repo, ticket }).run(runId).planApproved.path);
  } catch (error) {
    if (!(error instanceof Error && isEnoent(error))) throw error;
  }
}

/** Read-only approval lookup. Never writes or unlinks `plan.approved`. */
export function readPlanApproval(options: ApprovalCurrentOptions): PlanApprovalView {
  return viewOf(options);
}

/** Approval handle bound to one run. `record` writes the row, then `plan.approved`. */
export function openPlanApproval(run: Run): PlanApproval {
  const options: ApprovalCurrentOptions = {
    env: run.context.env,
    reader: run.context.reader,
    repo: run.repo,
    ticket: run.ticket,
    runId: run.runId,
  };
  const view = viewOf(options);
  return {
    currency: () => view.currency(),
    isCurrent: () => view.isCurrent(),
    assertCurrent: () => view.assertCurrent(),
    get planHash() {
      return view.planHash;
    },
    get approver() {
      return view.approver;
    },
    get client() {
      return view.client;
    },
    get approvedAt() {
      return view.approvedAt;
    },
    get file() {
      return view.file;
    },
    get rows() {
      return view.rows;
    },
    hashMatches: () => view.hashMatches(),
    matchingRow: () => view.matchingRow(),
    record({ approver, client }) {
      const markdown = openRunFolder(options.env, { repo: options.repo, ticket: options.ticket }).run(options.runId).plan.read() ?? '';
      return recordApproval({
        env: options.env,
        deps: run.context.deps,
        log: run.context.log,
        repo: options.repo,
        ticket: options.ticket,
        runId: options.runId,
        markdown,
        approver,
        client,
      });
    },
    void() {
      voidApproval({ env: options.env, repo: options.repo, ticket: options.ticket, runId: options.runId });
    },
  };
}

/**
 * Records an approval of `markdown`: one `approvals` row, then `plan.approved` in the run folder. The one
 * writer of both, so the row and the file always carry the same hash and time.
 */
export function recordApproval(options: RecordApprovalOptions) {
  return writeRecord(options);
}

/** True when `plan.approved` and an `approvals` row both hold the hash of the current `plan.md`. */
export function approvalIsCurrent(options: ApprovalCurrentOptions): boolean {
  return readPlanApproval(options).isCurrent();
}

/** Refuses (exit 2) a run whose approval is missing, or does not match the current `plan.md`. */
export function assertApprovalCurrent(options: ApprovalCurrentOptions): void {
  readPlanApproval(options).assertCurrent();
}

/** Removes `plan.approved`. The `approvals` row stays; a missing file is fine. */
export function voidApproval({ env, repo, ticket, runId }: VoidApprovalOptions): void {
  removeApprovedFile(env, repo, ticket, runId);
}
