import { isLive, RUN_STATUSES, type RunStatus } from '../src/event-log/schema';
import { durationWords } from '../src/platform/duration';
import { parseStepName, type StepId, type StepKind } from '../src/event-log/step-id';

export const DASH = '\u2013';

const AMBER = new Set<RunStatus>(['budget', 'timeout', 'cost_missing', 'cannot_reproduce', 'config_drift']);
const NEUTRAL = new Set<RunStatus>(['refused', 'killed', 'interrupted', 'abandoned']);
const COST_LABELS = ['reported + est.', 'reported', 'est.'] as const;

type StatusKind = 'live' | 'human' | 'ok' | 'attention' | 'solid' | 'amber' | 'neutral';

export function splitCost(cost: string): { figure: string; label: string | null } {
  const marked = cost.startsWith('\u2265 ');
  const body = marked ? cost.slice(2) : cost;
  for (const label of COST_LABELS) {
    const suffix = ` ${label}`;
    if (!body.endsWith(suffix)) continue;
    const figure = body.slice(0, -suffix.length);
    return { figure: marked ? `\u2265 ${figure}` : figure, label };
  }
  return { figure: cost, label: null };
}

export function compactTokens(tokens: string): string {
  if (!/^\d+$/.test(tokens)) return tokens;
  const value = Number(tokens);
  if (value >= 1_000_000) return `${trimZeros(value / 1_000_000)}M`;
  if (value >= 1000) return `${trimZeros(value / 1000)}k`;
  return tokens;
}

export function tokenCount(value: number | null): string {
  return value === null ? DASH : compactTokens(String(Math.trunc(value)));
}

export function byteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${sizeFigure(kb)} KB`;
  return `${sizeFigure(kb / 1024)} MB`;
}

function sizeFigure(value: number): string {
  return value >= 10 ? String(Math.round(value)) : value.toFixed(1);
}

/** `1440×900`. Null when the size of the picture is not known. */
export function pixelSize({ width, height }: { width: number | null; height: number | null }): string | null {
  return width === null || height === null ? null : `${width}\u00d7${height}`;
}

/** `12345678..` */
export function hashPrefix(hash: string | null): string {
  return hash === null || hash === '' ? DASH : `${hash.slice(0, 8)}..`;
}

/** `12345678…abcd`. A value of 16 characters or fewer stays whole. */
export function hashEnds(hash: string): string {
  return hash.length <= 16 ? hash : `${hash.slice(0, 8)}\u2026${hash.slice(-4)}`;
}

function trimZeros(value: number): string {
  return value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export function variant(runStatus: RunStatus | null): StatusKind {
  // A revision is live work, but its badge stays amber as the mockup draws it.
  if (runStatus === 'changes_requested') return 'amber';
  if (isLive(runStatus)) return 'live';
  if (runStatus === 'awaiting_approval' || runStatus === 'awaiting_mockup_approval') return 'human';
  if (runStatus === 'passed' || runStatus === 'approved') return 'ok';
  if (runStatus === 'needs_human') return 'attention';
  if (runStatus === 'breach') return 'solid';
  if (runStatus !== null && AMBER.has(runStatus)) return 'amber';
  if (runStatus !== null && NEUTRAL.has(runStatus)) return 'neutral';
  return 'neutral';
}

export function runStatusOf(value: string | null): RunStatus | null {
  return RUN_STATUSES.find((status) => status === value) ?? null;
}

export function stepTone(status: string): 'live' | 'ok' | 'attention' | 'neutral' {
  if (status === 'running') return 'live';
  if (status === 'done') return 'ok';
  if (status === 'failed') return 'attention';
  return 'neutral';
}

// Flow F is keyed by the pull request URL, so its ticket key comes from the review.
export function runTicket(run: { ticket: string | null; review: { ticket: string | null } | null }): string {
  return run.review?.ticket ?? run.ticket ?? DASH;
}

export function fixLoopCount(loops: { count: number; cap: number | null }): string {
  return `${loops.count} / ${loops.cap ?? DASH}`;
}

export function attemptsOf<T extends { step: string; attempt: number }>(steps: readonly T[], step: string): T[] {
  return steps.filter((item) => item.step === step).sort((left, right) => left.attempt - right.attempt);
}

export function span(startedAt: string | null, endedAt: string | null): string {
  if (startedAt === null || endedAt === null) return DASH;
  const ms = Date.parse(endedAt) - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return DASH;
  return durationWords(ms);
}

/** A position in a recording, `1:04`. */
export function videoClock(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The same to the millisecond, `1:04.188`, because Factory does several actions in a second. */
export function videoClockMs(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  return `${videoClock(ms / 1000)}.${String(ms % 1000).padStart(3, '0')}`;
}

export function offsetInRun(runStart: string | null, stepStart: string | null): string {
  const body = span(runStart, stepStart);
  return body === DASH ? DASH : `+${body}`;
}

export function stepLabel(step: string, attempt: number | null): string {
  return attempt !== null && attempt >= 2 ? `${step} \u00b7 attempt ${String(attempt)}` : step;
}

const EXIT_WORDS: Record<string, string> = {
  malformed: 'malformed output',
  timeout: 'timeout',
  exit_nonzero: 'exit nonzero',
  killed: 'killed',
  breach: 'breach',
  budget: 'budget',
  cost_missing: 'cost missing',
  schema_invalid: 'schema invalid',
  error: 'error',
};

/** Whether a later attempt of the same step started. */
export function retriedStep(steps: readonly { step: string; attempt: number }[], row: { step: string; attempt: number }): boolean {
  return steps.some((item) => item.step === row.step && item.attempt > row.attempt);
}

export function exitReasonWords(reason: string | null, hasLaterAttempt: boolean): string | null {
  if (reason === null || reason === 'ok') return null;
  const words = EXIT_WORDS[reason] ?? reason.replaceAll('_', ' ');
  return reason === 'malformed' && hasLaterAttempt ? `${words}, retried` : words;
}

const SAFE_SHELL_PATH = /^[A-Za-z0-9_./:@%+=,-]+$/;

/** POSIX-quote `path` when it is not already a safe shell word. */
function shellPath(path: string): string {
  if (SAFE_SHELL_PATH.test(path)) return path;
  return `'${path.replaceAll("'", `'\\''`)}'`;
}

/**
 * Starts the app of a worktree in a terminal. The shell expands `"$PORT"` in the command itself, so `PORT` is set before
 * it. The brackets keep the folder and the variable out of the shell of the person who pastes it.
 */
export function appRunCommand(path: string, { command, port, cwd }: { command: string; port: number | null; cwd: string | null }): string {
  const folder = shellPath(cwd === null ? path : `${path}/${cwd}`);
  return `(cd ${folder} && ${port === null ? '' : `export PORT=${port} && `}${command})`;
}

/**
 * `vscode://file/<root>/<path>:<line>:<column>`. Null when `path` is not a plain relative path inside `root`.
 * A line or column that is not a positive integer is left out.
 */
export function editorUri(editor: 'vscode' | 'cursor', root: string, path: string, line?: number | null, column?: number | null): string | null {
  if (path === '' || path.startsWith('/') || path.includes('\\') || path.split('/').includes('..')) return null;
  const position = (value: number | null | undefined): value is number => Number.isInteger(value) && Number(value) > 0;
  const at = !position(line) ? '' : position(column) ? `:${String(line)}:${String(column)}` : `:${String(line)}`;
  try {
    return `${editor}://file${`${root}/${path}`.split('/').map(encodeURIComponent).join('/')}${at}`;
  } catch {
    // A lone surrogate has no UTF-8 form, so no link can name that file.
    return null;
  }
}

const PURPOSES: Record<StepKind, (id: StepId) => string> = {
  plan: () => 'Write the plan',
  grill: ({ round }) => (round === 1 ? 'Grill the ticket' : `Grill the ticket again for version ${round}`),
  mockup: ({ round, redraw }) => (redraw === 0 ? `Draw mockup version ${round}` : `Fix overlaps ${redraw} in mockup version ${round}`),
  write_tests: () => 'Write the frozen tests',
  write_repro: () => 'Write the reproduction test',
  build: () => 'Implement the plan',
  fix: ({ round }) => `Fix gate failure ${round}`,
  'verify-fix': ({ round }) => `Fix verifier failure ${round}`,
  'review-fix': ({ round }) => `Fix review findings ${round}`,
  review: () => 'Review the diff',
  filter: () => 'Filter the review findings',
  explore: () => 'Check the criteria in the running app',
};

// shortcut: purpose phrases are fixed in the UI, remove them when a writer stores steps.purpose
export function purposeOf(step: string, stored: string | null): string {
  if (stored !== null) return stored;
  const id = parseStepName(step);
  return id === undefined ? step : PURPOSES[id.kind](id);
}

/** The viewer's zone. Tests spy this so a fixture instant stays a fixed clock. */
export function viewerZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** `HH:MM:SS` in `zone` (default the viewer), 24-hour. Unparsable input is an en dash. */
export function localClock(iso: string | null, zone: string = viewerZone()): string {
  if (iso === null || iso === '') return DASH;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return DASH;
  const parts = new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZone: zone,
  }).formatToParts(date);
  const hour = parts.find((part) => part.type === 'hour')?.value;
  const minute = parts.find((part) => part.type === 'minute')?.value;
  const second = parts.find((part) => part.type === 'second')?.value;
  if (hour === undefined || minute === undefined || second === undefined) return DASH;
  return `${hour}:${minute}:${second}`;
}
