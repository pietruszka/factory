import type { SQLOutputValue } from 'node:sqlite';

import { runHistoryOfRows } from '../event-log/history.js';
import { readTolerantPayload } from '../event-log/payloads.js';
import { isPhase, startsNewRun, STOP_STATUSES } from '../event-log/schema.js';
import { exitCodeOf, reasonOf } from './flow-state.js';

type Row = Record<string, SQLOutputValue>;

export interface NextActionJson {
  /** What the box is about. `gone` is a run in a phase with no live process. */
  kind: 'stopped' | 'approval' | 'approved' | 'mockup' | 'gone' | 'passed';
  /** The phase the run is in, or the last one it was in. */
  phase: string;
  /** Why it stopped, as stored: an exit reason, or the words of the router. */
  reason: string | null;
  /** The gate that failed in the last round of the phase the run stopped in. */
  gate: { command: string; log_path: string } | null;
  /** The sentence saved with the stop. Null when it is only a command. */
  note: string | null;
  /** Bare commands to copy, the first one first. */
  commands: string[];
  exit_code: number | null;
}

interface NextActionInput {
  ticket: string | null;
  flow: string | null;
  status: string | null;
  stale: boolean;
  /** Every event of the run, in id order. */
  events: readonly Row[];
  steps: readonly { status: string; exit_reason: string | null }[];
  /** The plan that is on disk now has an approval. */
  approved: boolean;
  /** A newer run of the ticket replaced this one, so a command would act on that one. */
  replaced: boolean;
  outcomes: number;
  worktree: { exists: boolean } | null;
  /** The run left before an approved build, so `factory resume` refuses it. */
  abandon: () => boolean;
}

/**
 * The first command in a sentence factory wrote, or undefined. Only a command with a ticket or an address counts.
 * shortcut: reads the text, because `run_stop` stores only a sentence. Store the command in the event when a sentence stops fitting.
 */
export function commandIn(sentence: string): string | undefined {
  const value = String.raw`'[^']*'|"[^"]*"|\+\d+|<[^>]+>`;
  const flag = String.raw` --(?:from [a-z_-]+|[a-z-]+(?: (?:${value}))?)`;
  return new RegExp(String.raw`factory [a-z-]+ (?:[A-Z][A-Z0-9_]*-\d+|https?://[^\s\x60]*[^\s\x60.,])(?:${flag})*`).exec(sentence)?.[0];
}

/** What a person does next with a run. Null while it works normally, and when nothing is left to do. */
export function nextActionOf(input: NextActionInput): NextActionJson | null {
  const { ticket, status, events, replaced } = input;
  if (ticket === null || status === null) return null;
  const moves = events.filter((event) => event.type === 'run_status').map((event) => ({ id: Number(event.id), to: readTolerantPayload(event, 'run_status')?.to }));
  const entered = moves.filter((move) => move.to !== undefined && isPhase(move.to)).at(-1);
  const phase = isPhase(status) ? status : entered?.to ?? 'preflight';
  const action = (kind: NextActionJson['kind'], ...commands: string[]): NextActionJson =>
    ({ kind, phase, reason: null, gate: null, note: null, commands, exit_code: null });

  if (status === 'awaiting_approval') return input.approved ? action('approved', `factory run ${ticket}`) : action('approval', `factory approve ${ticket}`);
  if (status === 'awaiting_mockup_approval') return action('mockup', `factory resume ${ticket} --approve`, `factory resume ${ticket} --changes --note "..."`);
  if (isPhase(status)) return input.stale ? action('gone', `factory status ${ticket}`) : null;
  // A flow F run reviews a pull request somebody else opened, so it has no outcome to record.
  if (status === 'passed') return input.outcomes > 0 || replaced || input.flow === 'F' ? null : action('passed', `factory outcome ${ticket} accepted`);
  if (!STOP_STATUSES.some((stop) => stop === status)) return null;

  const note = readTolerantPayload(runHistoryOfRows(events).latestStop(status), 'run_stop')?.next ?? null;
  const stored = note === null ? undefined : commandIn(note);
  const command = (): string => {
    if (startsNewRun(status)) return `factory run ${ticket}`;
    const next = stored ?? (input.abandon() ? `factory abandon ${ticket}` : `factory resume ${ticket}`);
    // A resume never makes a new worktree.
    return next.startsWith('factory resume') && input.worktree?.exists === false ? `factory abandon ${ticket}` : next;
  };
  // The latest result of each gate since the run entered the phase. A gate that passed after a fix did not stop it.
  const gates = new Map(events.filter((event) => event.type === 'gate' && Number(event.id) > (entered?.id ?? 0)).map((event) => [readTolerantPayload(event, 'gate')?.command, event]));
  const failed = phase === 'gating' ? readTolerantPayload([...gates.values()].filter((event) => event.status === 'failed').at(-1), 'gate') : undefined;
  return {
    ...action('stopped', ...(replaced ? [] : [command()])),
    reason: reasonOf(status, events, input.steps),
    gate: failed === undefined ? null : { command: failed.command, log_path: failed.log_path },
    note: note === stored ? null : note,
    exit_code: exitCodeOf(status),
  };
}
