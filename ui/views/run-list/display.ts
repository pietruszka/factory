import { formatUsdCents } from '../../../src/cost/format';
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

const LIVE = new Set<RunStatus>(['preflight', 'routing', 'planning', 'building', 'gating', 'verifying', 'reviewing', 'opening_pr', 'reproducing', 'drafting', 'context', 'grilling', 'mockup', 'changes_requested']);
const STOPPED = new Set<RunStatus>(['budget', 'timeout', 'cost_missing', 'cannot_reproduce', 'config_drift', 'killed', 'interrupted', 'breach']);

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
  if (run.status === 'budget' && run.cap_usd_effective !== null) return `cap ${formatUsdCents(run.cap_usd_effective)} reached`;
  if (run.refinement_line !== null) return run.refinement_line;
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

export function matchesStatus(runStatus: RunStatus | null, filter: string): boolean {
  if (filter === 'all') return true;
  if (filter === 'active') return runStatus !== null && LIVE.has(runStatus);
  if (filter === 'approval') return runStatus === 'awaiting_approval' || runStatus === 'awaiting_mockup_approval';
  if (filter === 'stopped') return runStatus !== null && STOPPED.has(runStatus);
  return runStatus === filter;
}

export function matchesSearch(run: ListRun, query: string): boolean {
  if (query === '') return true;
  if (run.ticket === query) return true;
  if (run.pr === null) return false;
  return query === `PR #${run.pr.number}` || query === String(run.pr.number);
}
