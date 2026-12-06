import { useState } from 'react';
import { LuSearch } from 'react-icons/lu';
import { useSearchParams } from 'react-router';

import { formatUsd } from '../../../src/cost/format';
import type { RunStatus } from '../../../src/event-log/schema';
import { useRunList, type ListBody } from '../../hooks/use-run-list';
import {
  card,
  cards,
  cardTitle,
  chip,
  chipCount,
  chipOn,
  chips,
  columns,
  dot,
  dotTone,
  eyebrow,
  filterCluster,
  filterLabel,
  filters,
  fixLoops,
  flow,
  flowCol,
  flowEmpty,
  footer,
  headingRow,
  identity,
  lane,
  laneBar,
  laneBlock,
  lanes,
  laneState,
  lede,
  meta,
  metric,
  metricLabel,
  repo,
  runHeading,
  search,
  searchIcon,
  searchWrap,
  status,
  statusBlock,
  statusVariant,
  subline,
  summary,
  tier,
  tile,
  tileCount,
  tileHeading,
  tileSub,
  tiles,
  title,
  titleLine,
} from './run-list.css';

const FLOWS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
const LANES = ['router', 'planner', 'builder', 'gates', 'verifiers', 'reviewer'] as const;
const LANE_LABEL = {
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
const NEUTRAL = new Set<RunStatus>(['refused', 'killed', 'interrupted']);
const COST_LABELS = ['reported + est.', 'reported', 'est.'] as const;
const STATUS_CHIPS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'active', tone: 'live' },
  { id: 'approval', label: 'approval', tone: 'human' },
  { id: 'passed', label: 'passed', tone: 'ok' },
  { id: 'needs_human', label: 'needs_human', tone: 'attention' },
  { id: 'stopped', label: 'stopped', tone: 'amber' },
  { id: 'refused', label: 'refused', tone: 'neutral' },
] as const;

type ListRun = ListBody['runs'][number];
type ChipTone = 'live' | 'human' | 'ok' | 'attention' | 'amber' | 'neutral';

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

function statusLine(run: ListRun): string | null {
  if (run.status === 'budget' && run.cap_usd_effective !== null) return `cap ${formatUsd(run.cap_usd_effective)} reached`;
  if (run.reason !== null) return run.reason;
  if (run.status !== null && LIVE.has(run.status) && run.step !== null) {
    const attempt = run.attempt === null ? '' : ` #${run.attempt}`;
    return run.stale ? `${run.step}${attempt}` : `${run.step}${attempt} \u00b7 live`;
  }
  return run.next;
}

function titleOf(run: ListRun): string {
  if (run.flow === 'F' && run.pr !== null) return `PR #${run.pr.number}`;
  return run.ticket ?? '';
}

function metaLine(run: ListRun): string | null {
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

function splitCost(cost: string): { figure: string; label: string | null } {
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

function compactTokens(tokens: string): string {
  if (!/^\d+$/.test(tokens)) return tokens;
  const value = Number(tokens);
  if (value >= 1_000_000) return `${trimZeros(value / 1_000_000)}M`;
  if (value >= 1000) return `${trimZeros(value / 1000)}k`;
  return tokens;
}

function trimZeros(value: number): string {
  return value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function footerLeft(data: ListBody, shownCount: number): string {
  const schema = data.server.db_schema_version === null ? '' : `schema v${data.server.db_schema_version}`;
  const parts = [
    `Showing ${shownCount} of ${data.runs.length} runs`,
    `factory ${data.server.factory_version}`,
    schema,
    `${data.server.host}:${data.server.port}`,
    `polling every ${data.server.poll_interval_ms / 1000} s`,
  ];
  return parts.filter((part) => part !== '').join(' \u00b7 ');
}

function variant(runStatus: RunStatus | null): keyof typeof statusVariant {
  if (runStatus !== null && LIVE.has(runStatus)) return 'live';
  if (runStatus === 'awaiting_approval') return 'human';
  if (runStatus === 'passed') return 'ok';
  if (runStatus === 'needs_human') return 'attention';
  if (runStatus === 'breach') return 'solid';
  if (runStatus !== null && AMBER.has(runStatus)) return 'amber';
  if (runStatus !== null && NEUTRAL.has(runStatus)) return 'neutral';
  return 'neutral';
}

function matchesStatus(runStatus: RunStatus | null, filter: string): boolean {
  if (filter === 'all') return true;
  if (filter === 'active') return runStatus !== null && LIVE.has(runStatus);
  if (filter === 'approval') return runStatus === 'awaiting_approval';
  if (filter === 'stopped') return runStatus !== null && STOPPED.has(runStatus);
  return runStatus === filter;
}

function matchesSearch(run: ListRun, query: string): boolean {
  if (query === '') return true;
  if (run.ticket === query) return true;
  if (run.pr === null) return false;
  return query === `PR #${run.pr.number}` || query === String(run.pr.number);
}

function Chip({
  pressed,
  label,
  count,
  tone,
  onClick,
}: {
  pressed: boolean;
  label: string;
  count: number;
  tone?: ChipTone;
  onClick: () => void;
}) {
  return (
    <button type="button" className={pressed ? chipOn : chip} aria-pressed={pressed} aria-label={label} onClick={onClick}>
      {tone !== undefined ? <span className={`${dot} ${dotTone[tone]}`} /> : null}
      <span aria-hidden="true">{label}</span>
      <span className={chipCount} aria-hidden="true">{count}</span>
    </button>
  );
}

export function RunList() {
  const [params, setSearchParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const { data } = useRunList();
  const flowFilter = params.get('flow') ?? 'all';
  const statusFilter = params.get('status') ?? 'all';

  function write(nextFlow: string, nextStatus: string) {
    setSearchParams(new URLSearchParams([['flow', nextFlow], ['status', nextStatus]]));
  }

  const runs = data?.runs ?? [];
  const shown = runs.filter((run) => {
    if (flowFilter !== 'all' && run.flow !== flowFilter) return false;
    if (!matchesStatus(run.status, statusFilter)) return false;
    if (!matchesSearch(run, query)) return false;
    return true;
  });
  const presentFlows = FLOWS.filter((item) => runs.some((run) => run.flow === item));
  const approval = runs.filter((run) => run.status === 'awaiting_approval').length;
  const human = runs.filter((run) => run.status === 'needs_human').length;
  const needCount = approval + human;
  const weekCost = data === undefined ? null : splitCost(data.week.cost);

  return (
    <>
      <div className={headingRow}>
        <div>
          <p className={eyebrow}>Inspector · read-only</p>
          <h1 className={title}>Runs</h1>
          <p className={lede}>Every run in ~/.factory/factory.db and runs/, newest first. Nothing here changes a run, a file, a PR or Jira.</p>
        </div>
        {data === undefined || weekCost === null ? null : (
          <div className={tiles}>
            <section className={tile} aria-label="Active">
              <h2 className={tileHeading}>Active</h2>
              <p className={tileCount}>{data.active.count}</p>
              {data.active.count === 1 ? <p className={tileSub}>{data.active.status} · {data.active.ticket}</p> : null}
            </section>
            <section className={tile} aria-label="Need you">
              <h2 className={tileHeading}>Need you</h2>
              <p className={tileCount}>{needCount}</p>
              {needCount !== 0 ? <p className={tileSub}>approval {approval} · needs_human {human}</p> : null}
            </section>
            <section className={tile} aria-label="7 days">
              <h2 className={tileHeading}>{data.week.count} runs · 7 days</h2>
              <p className={tileCount}>{weekCost.figure}</p>
              {weekCost.label !== null ? <p className={tileSub}>{weekCost.label}</p> : null}
            </section>
          </div>
        )}
      </div>
      {data === undefined ? <p>Loading</p> : (
        <>
          <div className={filters}>
            <div className={filterCluster}>
              <span className={filterLabel}>Flow</span>
              <div className={chips} role="group" aria-label="Flow">
                <Chip pressed={flowFilter === 'all'} label="All" count={runs.length} onClick={() => write('all', statusFilter)} />
                {presentFlows.map((item) => (
                  <Chip
                    key={item}
                    pressed={flowFilter === item}
                    label={item}
                    count={runs.filter((run) => run.flow === item).length}
                    onClick={() => write(item, statusFilter)}
                  />
                ))}
              </div>
            </div>
            <div className={filterCluster}>
              <span className={filterLabel}>Status</span>
              <div className={chips} role="group" aria-label="Status">
                {STATUS_CHIPS.map((item) => (
                  <Chip
                    key={item.id}
                    pressed={statusFilter === item.id}
                    label={item.label}
                    count={runs.filter((run) => matchesStatus(run.status, item.id)).length}
                    tone={'tone' in item ? item.tone : undefined}
                    onClick={() => write(flowFilter, item.id)}
                  />
                ))}
              </div>
            </div>
            <label className={searchWrap}>
              <LuSearch className={searchIcon} size={12} aria-hidden />
              <input className={search} aria-label="Search" placeholder="Ticket or PR…" value={query} onChange={(event) => setQuery(event.target.value)} />
            </label>
          </div>
          <div className={columns} aria-hidden="true">
            <span className={runHeading}>Run</span>
            <span>Role lanes</span>
            <span>Status</span>
            <span>Cost</span>
            <span>Duration</span>
            <span>Tokens</span>
          </div>
          <div className={cards}>
            {shown.map((run) => {
              const line = statusLine(run);
              const clock = metaLine(run);
              const cost = splitCost(run.cost);
              const kind = variant(run.status);
              return (
                <article
                  className={card}
                  key={run.ticket ?? run.last_event_at ?? 'run'}
                  aria-label={run.ticket ?? ''}
                  data-live={kind === 'live' ? 'true' : undefined}
                >
                  <div className={flowCol}>
                    <p className={run.flow === null ? `${flow} ${flowEmpty}` : flow}>{run.flow ?? '\u2013'}</p>
                    {run.tier !== null ? <p className={tier} data-tier={run.tier}>{run.tier}</p> : null}
                  </div>
                  <div className={identity}>
                    <div className={titleLine}>
                      <h2 className={cardTitle}>{titleOf(run)}</h2>
                      {run.repo !== null ? <span className={repo}>{run.repo}</span> : null}
                    </div>
                    {run.summary !== null ? <p className={summary}>{run.summary}</p> : null}
                    {clock !== null ? <p className={meta}>{clock}</p> : null}
                  </div>
                  <div className={laneBlock}>
                    {run.fix_loops.cap !== null ? <p className={fixLoops}>fix loops {run.fix_loops.count}/{run.fix_loops.cap}</p> : null}
                    <ul className={lanes}>
                      {LANES.map((name) => (
                        <li key={name} className={lane} data-state={run.lanes[name]}>
                          <span className={`${laneBar} ${laneState[run.lanes[name]]}`} />
                          {LANE_LABEL[name]}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className={statusBlock}>
                    <p className={`${status} ${statusVariant[kind]}`} data-variant={kind}>{run.status}</p>
                    {line !== null ? <p className={subline}>{line}</p> : null}
                  </div>
                  <div>
                    <p className={metric}>{cost.figure}</p>
                    {cost.label !== null ? <p className={metricLabel}>{cost.label}</p> : null}
                  </div>
                  <p className={metric}>{run.duration}</p>
                  <p className={metric}>{compactTokens(run.tokens)}</p>
                </article>
              );
            })}
          </div>
          <footer className={footer}>
            <span>{footerLeft(data, shown.length)}</span>
            <span>No buttons here change runs, files, PRs or Jira.</span>
          </footer>
        </>
      )}
    </>
  );
}
