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

interface StepFiles {
  prompt: string | null;
  diff: string | null;
  plan: PlanRow[];
  review: string[];
  gaps: string[];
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
  if (folder !== undefined && repo !== null && ticket !== null) {
    const stem = promptStem(step, attemptNumber);
    const saved = readText(join(folder, 'prompts', `${stem}.md`));
    if (saved === undefined) gaps.push(promptGap(endedAt, nowMs, cleanedPaths(reader, runId), stem));
    else prompt = saved;
    const line = readText(openRunFolder(env, { repo, ticket }).diff.path)?.split('\n')[0];
    diff = line === undefined || line === '' ? null : line;
    const slice = planOf(env, repo, ticket);
    plan = slice.rows;
    if (slice.gap) gaps.push('plan.md');
  } else {
    gaps.push('missing', 'plan.md');
  }
  return { schema_version: 1, step: { prompt, diff, plan, review: reviewOf(reader, runId), gaps } };
}
