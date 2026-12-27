import { existsSync } from 'node:fs';
import type { SQLOutputValue } from 'node:sqlite';

import { readPayload } from '../event-log/payloads.js';
import { isPhase } from '../event-log/schema.js';
import { jsonText } from '../platform/json.js';
import { openRunFolder } from '../run-folder/folder.js';

/** Phases at or after the approved build. A stop that left one of these still resumes. */
const AFTER_APPROVAL = ['reproducing', 'building', 'gating', 'verifying', 'reviewing', 'opening_pr', 'drafting'] as const;

/** Minimal read used so this module does not import the event-log opener. */
export interface RecoveryQuery {
  query(sql: string, ...params: Array<string | number | null>): Array<Record<string, SQLOutputValue>>;
}

export interface RecoveryNext {
  next: string;
  nextCommand: string;
}

export interface Recovery {
  left: string | undefined;
  missingPlan: boolean;
  abandon: boolean;
  fac101: boolean;
}

/** Human next text and the one envelope command for a pre-approval stop. */
export function abandonThenPlan(ticket: string): RecoveryNext {
  return {
    next: `Abandon it with factory abandon ${ticket}, then start again with factory plan ${ticket}. factory plan ${ticket} --replace does both.`,
    nextCommand: `factory abandon ${ticket}`,
  };
}

/** What a person can do with a flow C run that waits for them. */
export function pauseNext(ticket: string): string {
  return `Approve it with factory resume ${ticket} --approve, or ask for changes with factory resume ${ticket} --changes --note "...".`;
}

function planMissing(env: NodeJS.ProcessEnv, repo: string, ticket: string, runId: string): boolean {
  return !existsSync(openRunFolder(env, { repo, ticket }).run(runId).plan.path);
}

/** The phase a run sits in, or the phase a stop left. Undefined when that was not recorded. */
export function phaseLeft(reader: RecoveryQuery, runId: string, status: string): string | undefined {
  if (isPhase(status)) return status;
  const last = reader.query(
    'SELECT status, payload_json FROM events WHERE run_id = ? AND type = ? ORDER BY id DESC LIMIT 1',
    runId,
    'run_status',
  )[0];
  if (last?.status !== status || !jsonText.safeParse(last.payload_json).success) return undefined;
  const from = readPayload(last, 'run_status').from;
  return isPhase(from) ? from : undefined;
}

function reachedBuilding(status: string, left: string | undefined): boolean {
  return AFTER_APPROVAL.some((phase) => phase === status || phase === left);
}

/** FAC-101: a timeout whose run folder has no `plan.md`. */
function fac101Timeout(status: string, missingPlan: boolean): boolean {
  return status === 'timeout' && missingPlan;
}

/**
 * Wall-clock timeout before `plan.md` exists. Caps are checked while the run is still `planning`,
 * so this also matches that in-progress status, not only a stored `timeout`.
 */
export function fac101PlanningTimeout(status: string, left: string | undefined, missingPlan: boolean): boolean {
  if (!missingPlan) return false;
  return status === 'timeout' || status === 'planning' || left === 'planning';
}

/** True when status and `factory run` should name abandon, not resume. */
export function advertiseAbandon(status: string, left: string | undefined, missingPlan: boolean): boolean {
  if (fac101Timeout(status, missingPlan)) return false;
  return !reachedBuilding(status, left);
}

export function recoveryOf(input: {
  env: NodeJS.ProcessEnv;
  reader: RecoveryQuery;
  runId: string;
  repo: string;
  ticket: string;
  status: string;
}): Recovery {
  const left = phaseLeft(input.reader, input.runId, input.status);
  const missingPlan = planMissing(input.env, input.repo, input.ticket, input.runId);
  return {
    left,
    missingPlan,
    fac101: fac101Timeout(input.status, missingPlan),
    abandon: advertiseAbandon(input.status, left, missingPlan),
  };
}
