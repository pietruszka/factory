import { useState } from 'react';
import { useSearchParams } from 'react-router';

import { formatUsd } from '../../../src/cost/format';
import { RUN_STATUSES, type RunStatus } from '../../../src/event-log/schema';
import { useRunList, type ListBody } from '../../hooks/use-run-list';
import {
  card,
  cards,
  cardTitle,
  field,
  filterLabel,
  filters,
  flow,
  footer,
  lanes,
  status,
  statusVariant,
  tile,
  tileCount,
  tileHeading,
  tiles,
  title,
} from './run-list.css';

const FLOWS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
const LANES = ['router', 'planner', 'builder', 'gates', 'verifiers', 'reviewer'] as const;
const LIVE = new Set<RunStatus>(['preflight', 'routing', 'planning', 'building', 'gating', 'verifying', 'reviewing', 'opening_pr']);
const AMBER = new Set<RunStatus>(['budget', 'timeout', 'cost_missing', 'cannot_reproduce', 'config_drift']);
const NEUTRAL = new Set<RunStatus>(['refused', 'killed', 'interrupted']);

type ListRun = ListBody['runs'][number];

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

function footerText(data: ListBody, shownCount: number): string {
  const schema = data.server.db_schema_version === null ? '' : `schema v${data.server.db_schema_version}`;
  const parts = [
    `Showing ${shownCount} of ${data.runs.length} runs`,
    `factory ${data.server.factory_version}`,
    schema,
    `${data.server.host}:${data.server.port}`,
    `polling every ${data.server.poll_interval_ms / 1000} s`,
    'No buttons here change runs, files, PRs or Jira.',
  ];
  return parts.filter((part) => part !== '').join(' ');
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

export function RunList() {
  const [params, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const { data } = useRunList();
  const flowFilter = params.get('flow') ?? 'all';
  const statusFilter = params.get('status') ?? 'all';

  function write(nextFlow: string, nextStatus: string) {
    setSearchParams(new URLSearchParams([['flow', nextFlow], ['status', nextStatus]]));
  }

  const runs = data?.runs ?? [];
  const shown = runs.filter((run) => {
    if (flowFilter !== 'all' && run.flow !== flowFilter) return false;
    if (statusFilter !== 'all' && run.status !== statusFilter) return false;
    if (search !== '' && run.ticket !== search) return false;
    return true;
  });
  const need = runs.find((run) => (
    (run.status === 'awaiting_approval' || run.status === 'needs_human') && run.next !== null
  ));

  return (
    <>
      <h1 className={title}>Runs</h1>
      {data === undefined ? <p>Loading</p> : (
        <>
          <div className={tiles}>
            <section className={tile} aria-label="Active">
              <h2 className={tileHeading}>Active</h2>
              <p className={tileCount}>{data.active.count}</p>
              {data.active.count === 1 ? <p>{data.active.status} · {data.active.step} · {data.active.ticket}</p> : null}
            </section>
            {need !== undefined ? (
              <section className={tile} aria-label="Need you">
                <h2 className={tileHeading}>Need you</h2>
                <p>{need.next}</p>
              </section>
            ) : null}
            <section className={tile} aria-label="7 days">
              <h2 className={tileHeading}>7 days</h2>
              <p className={tileCount}>{data.week.count}</p>
              <p>{data.week.cost}</p>
            </section>
          </div>
          <div className={filters}>
            <label className={filterLabel}>
              Flow
              <select className={field} aria-label="Flow" value={flowFilter} onChange={(event) => write(event.target.value, statusFilter)}>
                <option value="all">all</option>
                {FLOWS.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <label className={filterLabel}>
              Status
              <select className={field} aria-label="Status" value={statusFilter} onChange={(event) => write(flowFilter, event.target.value)}>
                <option value="all">all</option>
                {RUN_STATUSES.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <input className={field} aria-label="Search" value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <div className={cards}>
            {shown.map((run) => {
              const started = startedLine(run.started_at);
              const line = statusLine(run);
              return (
              <article className={card} key={run.ticket ?? run.last_event_at ?? 'run'} aria-label={run.ticket ?? ''}>
                <p className={flow}>{run.flow}</p>
                <div>
                  <h2 className={cardTitle}>{run.ticket}</h2>
                  {run.repo !== null ? <p>{run.repo}</p> : null}
                  {run.tier !== null ? <p>{run.tier}</p> : null}
                  {run.summary !== null ? <p>{run.summary}</p> : null}
                  {started !== null ? <p>{started}</p> : null}
                  <ul className={lanes}>
                    {LANES.map((lane) => <li key={lane}>{lane} {run.lanes[lane]}</li>)}
                  </ul>
                  {run.fix_loops.cap !== null ? <p>{run.fix_loops.count} / {run.fix_loops.cap}</p> : null}
                  {run.pr !== null ? <p>{`PR #${run.pr.number}`}</p> : null}
                  {line !== null ? <p>{line}</p> : null}
                </div>
                <p className={`${status} ${statusVariant[variant(run.status)]}`} data-variant={variant(run.status)}>{run.status}</p>
                <p>{run.cost}</p>
                <p>{run.duration}</p>
                <p>{run.tokens}</p>
              </article>
              );
            })}
          </div>
          <footer className={footer}>{footerText(data, shown.length)}</footer>
        </>
      )}
    </>
  );
}
