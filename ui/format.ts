import type { RunStatus } from '../src/event-log/schema';

export const DASH = '\u2013';

const LIVE = new Set<RunStatus>(['preflight', 'routing', 'planning', 'building', 'gating', 'verifying', 'reviewing', 'opening_pr', 'reproducing', 'drafting', 'context', 'grilling', 'mockup', 'changes_requested']);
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

function trimZeros(value: number): string {
  return value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export function variant(runStatus: RunStatus | null): StatusKind {
  if (runStatus !== null && LIVE.has(runStatus)) return 'live';
  if (runStatus === 'awaiting_approval' || runStatus === 'awaiting_mockup_approval') return 'human';
  if (runStatus === 'passed' || runStatus === 'approved') return 'ok';
  if (runStatus === 'needs_human') return 'attention';
  if (runStatus === 'breach') return 'solid';
  if (runStatus !== null && AMBER.has(runStatus)) return 'amber';
  if (runStatus !== null && NEUTRAL.has(runStatus)) return 'neutral';
  return 'neutral';
}

function words(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return hours > 0 ? `${hours}h ${minutes}m ${rest}s` : minutes > 0 ? `${minutes}m ${rest}s` : `${rest}s`;
}

export function span(startedAt: string | null, endedAt: string | null): string {
  if (startedAt === null || endedAt === null) return DASH;
  const ms = Date.parse(endedAt) - Date.parse(startedAt);
  if (!Number.isFinite(ms) || ms < 0) return DASH;
  return words(ms);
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

export function appRunCommand(path: string, command: string): string {
  return `cd ${shellPath(path)} && ${command}`;
}

// shortcut: purpose phrases are fixed in the UI, remove them when a writer stores steps.purpose
export function purposeOf(step: string, stored: string | null): string {
  if (stored !== null) return stored;
  if (step === 'plan') return 'Write the plan';
  if (step === 'write_tests') return 'Write the frozen tests';
  if (step === 'build') return 'Implement the plan';
  if (step.startsWith('review-fix-')) return `Fix review findings ${step.slice('review-fix-'.length)}`;
  if (step.startsWith('verify-fix-')) return `Fix verifier failure ${step.slice('verify-fix-'.length)}`;
  if (step.startsWith('review-')) return 'Review the diff';
  if (step.startsWith('fix-')) return `Fix gate failure ${step.slice('fix-'.length)}`;
  return step;
}
