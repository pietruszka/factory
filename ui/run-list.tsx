import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';

import { RUN_STATUSES } from '../src/event-log/schema.js';

const FLOWS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
const LANES = ['router', 'planner', 'builder', 'gates', 'verifiers', 'reviewer'] as const;
const LIVE = new Set(['preflight', 'routing', 'planning', 'building', 'gating', 'verifying', 'reviewing', 'opening_pr']);
const AMBER = new Set(['budget', 'timeout', 'cost_missing', 'cannot_reproduce', 'config_drift']);
const NEUTRAL = new Set(['refused', 'killed', 'interrupted']);

interface ListRun {
  ticket: string | null;
  flow: string | null;
  status: string | null;
  summary: string | null;
  cost: string;
  duration: string;
  tokens: string;
  next: string | null;
  last_event_at: string | null;
}

interface ListBody {
  runs: ListRun[];
  active: { count: number; status?: string | null; step?: string | null; ticket?: string | null };
  week: { count: number; cost: string };
}

function isListBody(value: unknown): value is ListBody {
  if (typeof value !== 'object' || value === null) return false;
  if (!('runs' in value) || !('active' in value) || !('week' in value)) return false;
  return Array.isArray(value.runs);
}

function variant(status: string): string {
  if (LIVE.has(status)) return 'live';
  if (status === 'awaiting_approval') return 'human';
  if (status === 'passed') return 'ok';
  if (status === 'needs_human') return 'attention';
  if (status === 'breach') return 'solid';
  if (AMBER.has(status)) return 'amber';
  if (NEUTRAL.has(status)) return 'neutral';
  return 'neutral';
}

export function RunList() {
  const [params, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [theme, setTheme] = useState('theme-dark');
  const [body, setBody] = useState<ListBody | null>(null);
  const flow = params.get('flow') ?? 'all';
  const status = params.get('status') ?? 'all';

  useEffect(() => {
    let gone = false;
    void fetch('/api/list').then(async (response) => {
      if (!response.ok || gone) return;
      const json: unknown = await response.json();
      if (!gone && isListBody(json)) setBody(json);
    });
    return () => {
      gone = true;
    };
  }, []);

  function write(nextFlow: string, nextStatus: string) {
    setSearchParams(new URLSearchParams([['flow', nextFlow], ['status', nextStatus]]));
  }

  const runs = body?.runs ?? [];
  const shown = runs.filter((run) => {
    if (flow !== 'all' && run.flow !== flow) return false;
    if (status !== 'all' && run.status !== status) return false;
    if (search !== '' && run.ticket !== search) return false;
    return true;
  });
  const need = runs.find((run) => (
    (run.status === 'awaiting_approval' || run.status === 'needs_human') && run.next !== null
  ));

  return (
    <div className={theme}>
      <header className="top">
        <div>
          <p className="eyebrow">Inspector · read-only</p>
          <h1>Runs</h1>
        </div>
        <button type="button" onClick={() => setTheme(theme === 'theme-dark' ? 'theme-light' : 'theme-dark')}>Theme</button>
      </header>
      {body === null ? <p>Loading</p> : (
        <>
          <div className="tiles">
            <section aria-label="Active">
              <h2>Active</h2>
              <p className="tile-count">{body.active.count}</p>
              {body.active.count === 1 ? <p>{body.active.status} · {body.active.step} · {body.active.ticket}</p> : null}
            </section>
            {need !== undefined ? (
              <section aria-label="Need you">
                <h2>Need you</h2>
                <p>{need.next}</p>
              </section>
            ) : null}
            <section aria-label="7 days">
              <h2>7 days</h2>
              <p className="tile-count">{body.week.count}</p>
              <p>{body.week.cost}</p>
            </section>
          </div>
          <div className="filters">
            <label>
              Flow
              <select aria-label="Flow" value={flow} onChange={(event) => write(event.target.value, status)}>
                <option value="all">all</option>
                {FLOWS.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <label>
              Status
              <select aria-label="Status" value={status} onChange={(event) => write(flow, event.target.value)}>
                <option value="all">all</option>
                {RUN_STATUSES.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <input aria-label="Search" value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <div className="cards">
            {shown.map((run) => (
              <article key={run.ticket ?? run.last_event_at ?? 'run'} aria-label={run.ticket ?? ''}>
                <p className="flow">{run.flow}</p>
                <div>
                  <h2>{run.ticket}</h2>
                  {run.summary !== null ? <p>{run.summary}</p> : null}
                  <ul className="lanes">
                    {LANES.map((lane) => <li key={lane}>{lane}</li>)}
                  </ul>
                </div>
                <p className="status" data-variant={variant(run.status ?? '')}>{run.status}</p>
                <p>{run.cost}</p>
                <p>{run.duration}</p>
                <p>{run.tokens}</p>
              </article>
            ))}
          </div>
          <footer>
            <p>Showing {shown.length} of {runs.length} runs</p>
            <p>{window.location.host}</p>
            <p>No buttons here change runs, files, PRs or Jira.</p>
          </footer>
        </>
      )}
    </div>
  );
}
