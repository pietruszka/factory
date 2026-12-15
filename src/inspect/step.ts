import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SQLOutputValue } from 'node:sqlite';

import { z } from 'zod';

import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import { readContextPack } from '../plan/context-pack.js';
import { acCheckText, validatePlan, type AcCheck } from '../plan/contract.js';
import { FactoryError } from '../platform/errors.js';
import { openRunFolder } from '../run-folder/folder.js';
import { isSlug } from '../run-folder/path.js';
import { promptStem } from '../run-folder/prompts.js';
import { approvalHash } from '../run-folder/progress.js';
import { approvalCurrencyOf, readApprovalFacts, type ApprovalFacts } from '../run-state/approval.js';

const ATTEMPT = /^[1-9]\d*$/;
const slugText = z.string().min(1);
/** Inclusive: the ticket says 30 days or more. `factory clean` deletes only after a strict 30 days. */
const PROMPT_EXPIRE_MS = 30 * 24 * 60 * 60 * 1000;

interface PlanRow {
  ac: number;
  text: string;
  check: string;
}

interface PlanSlice {
  rows: PlanRow[];
  gap: boolean;
  gaps: string[];
  /** Kept `ac_checks`, same order as `rows`. Empty when `gap` is true. `readStep` does not copy this. */
  entries: AcCheck[];
}

interface PlanOutputs {
  gap: boolean;
  ac_count: number;
  test_count: number;
  manual_count: number;
  /** Full `approvalHash`, or null when `gap`. */
  plan_hash: string | null;
  per_test: 'on' | 'off';
  approval: 'approved' | 'awaiting' | 'changed';
  approved_hash: string | null;
  approver: string | null;
  client: string | null;
  approved_at: string | null;
  /** The run ticket, so the card can name `factory run <ticket>` without a second request. */
  ticket: string | null;
}

interface ApprovalRow {
  hash: string;
  approver: string | null;
  client: string | null;
  approved_at: string | null;
}

interface StepFiles {
  prompt: string | null;
  diff: string | null;
  plan: PlanRow[];
  review: string[];
  gaps: string[];
  plan_outputs: PlanOutputs | null;
}

interface StepPage {
  schema_version: 1;
  step: StepFiles | null;
}

function textCell(value: SQLOutputValue | undefined): string | null {
  const parsed = slugText.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function endedAtOf(value: SQLOutputValue | undefined): string | null {
  const parsed = z.string().min(1).safeParse(value);
  return parsed.success ? parsed.data : null;
}

function cleanedPaths(reader: EventLogReadOnly, runId: string): string[] {
  const rows = reader.query(
    `SELECT payload_json FROM events WHERE run_id = ? AND type = 'retention_cleaned' ORDER BY id`,
    runId,
  );
  const paths: string[] = [];
  for (const row of rows) {
    try {
      for (const path of readPayload(row, 'retention_cleaned').paths) paths.push(path);
    } catch {
      // readRun already names a payload readPayload rejects.
    }
  }
  return paths;
}

function promptGap(endedAt: string | null, nowMs: number, paths: readonly string[], stem: string): 'expired' | 'missing' {
  if (paths.includes(`prompts/${stem}.md`)) return 'expired';
  if (endedAt === null) return 'missing';
  const age = nowMs - Date.parse(endedAt);
  if (Number.isFinite(age) && age >= PROMPT_EXPIRE_MS) return 'expired';
  return 'missing';
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

function folderOf(env: NodeJS.ProcessEnv, repo: string | null, ticket: string | null): string | undefined {
  if (repo === null || ticket === null) return undefined;
  try {
    return openRunFolder(env, { repo, ticket }).path;
  } catch (error) {
    if (error instanceof FactoryError) return undefined;
    throw error;
  }
}

export function planOf(env: NodeJS.ProcessEnv, repo: string, ticket: string): PlanSlice {
  const markdown = openRunFolder(env, { repo, ticket }).plan.read();
  const pack = readContextPack({ env, repo, ticket });
  const gaps: string[] = [];
  if (markdown === undefined) gaps.push('plan.md missing');
  if (pack === undefined) gaps.push('pack.json missing');
  if (markdown === undefined || pack === undefined) return { rows: [], gap: true, gaps, entries: [] };
  const verdict = validatePlan({ markdown, criteria: pack.criteria, protectedGlobs: pack.protectedGlobs });
  if (!verdict.ok) return { rows: [], gap: true, gaps: ['plan.md'], entries: [] };
  return {
    rows: verdict.plan.ac_checks.map((entry) => ({
      ac: entry.ac,
      text: pack.criteria.find((item) => item.ac === entry.ac)?.text ?? '',
      check: acCheckText(entry),
    })),
    gap: false,
    gaps: [],
    entries: verdict.plan.ac_checks,
  };
}

const packReport = z.object({
  gates: z.object({
    test_report: z.string().nullable().optional(),
  }).optional(),
});

function perTestOf(folder: string | undefined): 'on' | 'off' {
  if (folder === undefined) return 'off';
  const text = readText(join(folder, 'context', 'pack.json'));
  if (text === undefined) return 'off';
  try {
    const parsed = packReport.safeParse(JSON.parse(text));
    if (!parsed.success) return 'off';
    const report = parsed.data.gates?.test_report;
    return report !== undefined && report !== null && report !== '' ? 'on' : 'off';
  } catch {
    return 'off';
  }
}

function approvalRows(reader: EventLogReadOnly, runId: string): ApprovalRow[] {
  return reader.query(
    `SELECT plan_hash, approver, client, approved_at FROM approvals WHERE run_id = ? ORDER BY id`,
    runId,
  ).map((row) => ({
    hash: textCell(row.plan_hash) ?? '',
    approver: textCell(row.approver),
    client: textCell(row.client),
    approved_at: textCell(row.approved_at),
  }));
}

function rowMatching(rows: readonly ApprovalRow[], hash: string | null): ApprovalRow | null {
  if (hash === null) return null;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row !== undefined && row.hash === hash) return row;
  }
  return null;
}

const CARD_APPROVAL = {
  current: 'approved',
  missing: 'awaiting',
  stale: 'changed',
} as const;

function planOutputs(input: {
  reader: EventLogReadOnly;
  runId: string;
  folder: string | undefined;
  ticket: string | null;
  slice: PlanSlice | undefined;
}): PlanOutputs {
  const gap = input.slice === undefined || input.slice.gap;
  const entries = gap ? [] : input.slice?.entries ?? [];
  const markdown = gap || input.folder === undefined ? undefined : readText(join(input.folder, 'plan.md'));
  const planHash = markdown === undefined ? null : approvalHash(markdown);
  const file: ApprovalFacts | null = input.folder === undefined
    ? null
    : readApprovalFacts(join(input.folder, 'plan.approved'));
  const rows = approvalRows(input.reader, input.runId);
  const currency = approvalCurrencyOf({ planHash: gap ? null : planHash, file, rows });
  const latest = rows.length === 0 ? null : rows[rows.length - 1] ?? null;
  const identity = currency === 'current' ? rowMatching(rows, planHash) : null;
  return {
    gap,
    ac_count: entries.length,
    test_count: entries.filter((entry) => entry.test !== undefined).length,
    manual_count: entries.filter((entry) => entry.manual !== undefined).length,
    plan_hash: gap ? null : planHash,
    per_test: perTestOf(input.folder),
    approval: CARD_APPROVAL[currency],
    approved_hash: file?.hash ?? (latest === null || latest.hash === '' ? null : latest.hash),
    approver: identity?.approver ?? null,
    client: identity?.client ?? null,
    approved_at: identity?.approved_at ?? null,
    ticket: input.ticket,
  };
}

function reviewOf(reader: EventLogReadOnly, runId: string): string[] {
  const rows = reader.query(
    `SELECT payload_json FROM events WHERE run_id = ? AND type = 'review' ORDER BY id`,
    runId,
  );
  const last = rows[rows.length - 1];
  if (last === undefined) return [];
  try {
    return [...readPayload(last, 'review').problems];
  } catch {
    return [];
  }
}

/** The prompt, diff line, plan slice and review problems for one step attempt. Reads only. */
export function readStep(options: {
  reader: EventLogReadOnly;
  env: NodeJS.ProcessEnv;
  runId: string;
  step: string;
  attempt: string;
  nowMs: number;
}): StepPage {
  const { reader, env, runId, step, attempt, nowMs } = options;
  const attemptNumber = Number(attempt);
  if (!isSlug(step) || !ATTEMPT.test(attempt) || !Number.isSafeInteger(attemptNumber)) {
    return { schema_version: 1, step: null };
  }
  const row = reader.query('SELECT repo, ticket, ended_at FROM runs WHERE run_id = ?', runId)[0];
  if (row === undefined) return { schema_version: 1, step: null };
  const repo = textCell(row.repo);
  const ticket = textCell(row.ticket);
  const endedAt = endedAtOf(row.ended_at);
  const folder = folderOf(env, repo, ticket);
  const gaps: string[] = [];
  let prompt: string | null = null;
  let diff: string | null = null;
  let plan: PlanRow[] = [];
  let slice: PlanSlice | undefined;
  if (folder !== undefined && repo !== null && ticket !== null) {
    const stem = promptStem(step, attemptNumber);
    const saved = readText(join(folder, 'prompts', `${stem}.md`));
    if (saved === undefined) gaps.push(promptGap(endedAt, nowMs, cleanedPaths(reader, runId), stem));
    else prompt = saved;
    const line = readText(openRunFolder(env, { repo, ticket }).diff.path)?.split('\n')[0];
    diff = line === undefined || line === '' ? null : line;
    slice = planOf(env, repo, ticket);
    plan = slice.rows;
    if (slice.gap) gaps.push('plan.md');
  } else {
    gaps.push('missing', 'plan.md');
  }
  return {
    schema_version: 1,
    step: {
      prompt,
      diff,
      plan,
      review: reviewOf(reader, runId),
      gaps,
      plan_outputs: step === 'plan' ? planOutputs({ reader, runId, folder, ticket, slice }) : null,
    },
  };
}
