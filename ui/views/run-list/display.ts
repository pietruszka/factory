import { formatUsd } from '../../../src/cost/format';
import type { RunStatus } from '../../../src/event-log/schema';
import type { ListBody } from '../../hooks/use-run-list';
import type { ServerInfo } from '../../hooks/use-server';

export const FLOWS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
export const LANES = ['router', 'planner', 'builder', 'gates', 'verifiers', 'reviewer'] as const;
export const LANE_LABEL = {
  router: 'router',
  planner: 'planner',
  builder: 'builder',
  gates: 'gates',
  verifiers: 'verify',
  reviewer: 'review',
} as const;

const LIVE = new Set<RunStatus>(['preflight', 'routing', 'planning', 'building', 'gating', 'verifying', 'reviewing', 'opening_pr']);
const STOPPED = new Set<RunStatus>(['budget', 'timeout', 'cost_missing', 'cannot_reproduce', 'config_drift', 'killed', 'interrupted', 'breach']);
const AMBER = new Set<RunStatus>(['budget', 'timeout', 'cost_missing', 'cannot_reproduce', 'config_drift']);
const NEUTRAL = new Set<RunStatus>(['refused', 'killed', 'interrupted', 'abandoned']);
const COST_LABELS = ['reported + est.', 'reported', 'est.'] as const;

export const STATUS_CHIPS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'active', tone: 'live' },
  { id: 'approval', label: 'approval', tone: 'human' },
  { id: 'passed', label: 'passed', tone: 'ok' },
  { id: 'needs_human', label: 'needs_human', tone: 'attention' },
  { id: 'stopped', label: 'stopped', tone: 'amber' },
  { id: 'refused', label: 'refused', tone: 'neutral' },
] as const;

export type ListRun = ListBody['runs'][number];
export type ChipTone = 'live' | 'human' | 'ok' | 'attention' | 'amber' | 'neutral';
type StatusKind = 'live' | 'human' | 'ok' | 'attention' | 'solid' | 'amber' | 'neutral';

export function cardKey(run: ListRun): string {
  return run.run_id ?? run.ticket ?? run.last_event_at ?? 'run';
}

export function cardTestId(run: ListRun): string {
  return `run-list.card.${run.ticket ?? run.run_id ?? run.last_event_at ?? 'run'}`;
}

function startedLine(startedAt: string | null): string | null {
  if (startedAt === null) return null;
  const start = Date.parse(startedAt);
  if (Number.isNaN(start)) return null;
  const clock = new Date(start);
  const hh = String(clock.getUTCHours()).padStart(2, '0');
  const mm = String(clock.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} \u00b7 ${ageLabel(Date.now() - start)}`;
}

function ageLabel(delta: number): string {
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (delta < minute) return '0m ago';
  if (delta < hour) return `${Math.floor(delta / minute)}m ago`;
  if (delta < day) return `${Math.floor(delta / hour)}h ago`;
  return `${Math.floor(delta / day)}d ago`;
}

export function statusLine(run: ListRun): string | null {
  if (run.status === 'budget' && run.cap_usd_effective !== null) return `cap ${formatUsd(run.cap_usd_effective)} reached`;
  if (run.reason !== null) return run.reason;
  if (run.status !== null && LIVE.has(run.status) && run.step !== null) {
    const attempt = run.attempt === null ? '' : ` #${run.attempt}`;
    return run.stale ? `${run.step}${attempt}` : `${run.step}${attempt} \u00b7 live`;
  }
  return run.next;
}

export function titleOf(run: ListRun): string {
  if (run.flow === 'F' && run.pr !== null) return `PR #${run.pr.number}`;
  return run.ticket ?? '';
}

export function metaLine(run: ListRun): string | null {
  const started = startedLine(run.started_at);
  const trail = run.flow === 'F' && run.pr !== null && run.ticket !== null
    ? `ticket ${run.ticket}`
    : run.flow !== 'F' && run.pr !== null
      ? `PR #${run.pr.number}`
      : null;
  const clock = started === null ? null : `started ${started}`;
  if (clock === null) return trail;
  if (trail === null) return clock;
  return `${clock} \u00b7 ${trail}`;
}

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

export function footerLeft(data: ListBody, server: ServerInfo | undefined, shownCount: number): string {
  if (server === undefined) return `Showing ${shownCount} of ${data.runs.length} runs`;
  const schema = server.db_schema_version === null ? '' : `schema v${server.db_schema_version}`;
  const parts = [
    `Showing ${shownCount} of ${data.runs.length} runs`,
    `factory ${server.factory_version}`,
    schema,
    `${server.host}:${server.port}`,
    `polling every ${server.poll_interval_ms / 1000} s`,
  ];
  return parts.filter((part) => part !== '').join(' \u00b7 ');
}

export function variant(runStatus: RunStatus | null): StatusKind {
  if (runStatus !== null && LIVE.has(runStatus)) return 'live';
  if (runStatus === 'awaiting_approval') return 'human';
  if (runStatus === 'passed') return 'ok';
  if (runStatus === 'needs_human') return 'attention';
  if (runStatus === 'breach') return 'solid';
  if (runStatus !== null && AMBER.has(runStatus)) return 'amber';
  if (runStatus !== null && NEUTRAL.has(runStatus)) return 'neutral';
  return 'neutral';
}

export function matchesStatus(runStatus: RunStatus | null, filter: string): boolean {
  if (filter === 'all') return true;
  if (filter === 'active') return runStatus !== null && LIVE.has(runStatus);
  if (filter === 'approval') return runStatus === 'awaiting_approval';
  if (filter === 'stopped') return runStatus !== null && STOPPED.has(runStatus);
  return runStatus === filter;
}

export function matchesSearch(run: ListRun, query: string): boolean {
  if (query === '') return true;
  if (run.ticket === query) return true;
  if (run.pr === null) return false;
  return query === `PR #${run.pr.number}` || query === String(run.pr.number);
}
