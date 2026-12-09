import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SQLOutputValue } from 'node:sqlite';

import { z } from 'zod';

import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import { readContextPack } from '../plan/context-pack.js';
import { validatePlan } from '../plan/contract.js';
import { FactoryError } from '../platform/errors.js';
import { isSlug, runFolderPath } from '../run-folder/path.js';
import { promptStem } from '../run-folder/prompts.js';

const ATTEMPT = /^[1-9]\d*$/;
const slugText = z.string().min(1);

interface PlanRow {
  ac: number;
  text: string;
  check: string;
}

interface PlanSlice {
  rows: PlanRow[];
  gap: boolean;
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
    return runFolderPath(env, repo, ticket);
  } catch (error) {
    if (error instanceof FactoryError) return undefined;
    throw error;
  }
}

function planOf(env: NodeJS.ProcessEnv, repo: string, ticket: string, folder: string): PlanSlice {
  const markdown = readText(join(folder, 'plan.md'));
  const pack = readContextPack({ env, repo, ticket });
  if (markdown === undefined || pack === undefined) return { rows: [], gap: true };
  const verdict = validatePlan({ markdown, criteria: pack.criteria, protectedGlobs: pack.protectedGlobs });
  if (!verdict.ok) return { rows: [], gap: true };
  return {
    rows: verdict.plan.ac_checks.map((entry) => ({
      ac: entry.ac,
      text: pack.criteria.find((item) => item.ac === entry.ac)?.text ?? '',
      check: entry.test ?? entry.manual ?? '',
    })),
    gap: false,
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
}): StepPage {
  const { reader, env, runId, step, attempt } = options;
  const attemptNumber = Number(attempt);
  if (!isSlug(step) || !ATTEMPT.test(attempt) || !Number.isSafeInteger(attemptNumber)) {
    return { schema_version: 1, step: null };
  }
  const row = reader.query('SELECT repo, ticket FROM runs WHERE run_id = ?', runId)[0];
  if (row === undefined) return { schema_version: 1, step: null };
  const repo = textCell(row.repo);
  const ticket = textCell(row.ticket);
  const folder = folderOf(env, repo, ticket);
  const gaps: string[] = [];
  let prompt: string | null = null;
  let diff: string | null = null;
  let plan: PlanRow[] = [];
  if (folder !== undefined && repo !== null && ticket !== null) {
    const saved = readText(join(folder, 'prompts', `${promptStem(step, attemptNumber)}.md`));
    // shortcut: a missing prompt is always missing; INS-11 names it expired after 30 days
    if (saved === undefined) gaps.push('missing');
    else prompt = saved;
    const line = readText(join(folder, 'evidence', 'diff.patch'))?.split('\n')[0];
    diff = line === undefined || line === '' ? null : line;
    const slice = planOf(env, repo, ticket, folder);
    plan = slice.rows;
    if (slice.gap) gaps.push('plan.md');
  } else {
    gaps.push('missing', 'plan.md');
  }
  return { schema_version: 1, step: { prompt, diff, plan, review: reviewOf(reader, runId), gaps } };
}
