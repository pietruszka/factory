import { useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useParams } from 'react-router';

import type { DetailRun } from '../../hooks/use-run-detail';
// shortcut: token, cost and badge display live in the run-list folder, move them when a third screen needs them
import { compactTokens, splitCost, variant } from '../run-list/display';
import {
  badge, crumb, crumbLink, draft, figure, identity, identityKey, meta, metaItem, metaKey,
  page, prLink, sub, summary, tab, tabButton, tabMark, tabOn, tabs, tile, tileLabel, tiles, title, titleRow,
} from './run-detail.css';

const DASH = '\u2013';

function tokens(value: number | null): string {
  return value === null ? DASH : compactTokens(String(Math.trunc(value)));
}

function tabClass({ isActive }: { isActive: boolean }): string {
  return `${tabButton} ${isActive ? tabOn : tab}`;
}

function Tabs({ runId }: { runId: string }) {
  const row = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  const [box, setBox] = useState<{ x: number; w: number } | null>(null);

  useLayoutEffect(() => {
    const root = row.current;
    if (!root) return;
    const measure = (): void => {
      const active = root.querySelector<HTMLElement>('[aria-current="page"]');
      if (!active) return;
      const x = active.offsetLeft;
      const w = active.offsetWidth;
      setBox((prev) => prev !== null && prev.x === x && prev.w === w ? prev : { x, w });
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    // A label can change width without resizing the row.
    for (const link of Array.from(root.querySelectorAll('a'))) observer.observe(link);
    return () => observer.disconnect();
  }, [pathname]);

  return (
    <div className={tabs} ref={row}>
      <NavLink end className={tabClass} to={`/runs/${runId}`} data-testid="run-detail.tabs.timeline">Timeline</NavLink>
      <NavLink className={tabClass} to={`/runs/${runId}/gates`} data-testid="run-detail.tabs.gates">Gates & verifiers</NavLink>
      <NavLink className={tabClass} to={`/runs/${runId}/events`} data-testid="run-detail.tabs.event-log">Event log</NavLink>
      {box === null ? null : (
        <span className={tabMark} aria-hidden="true" style={{ transform: `translateX(${box.x}px)`, width: box.w }} />
      )}
    </div>
  );
}

export function Header({ run }: { run: DetailRun }) {
  const { runId = '' } = useParams();
  const cost = splitCost(run.totals.cost);
  const latest = run.approvals[run.approvals.length - 1];
  const planHash = run.status === 'awaiting_approval' ? latest?.plan_hash ?? null : null;
  const cap = run.fix_loops.cap === null ? DASH : String(run.fix_loops.cap);
  const ticket = run.ticket ?? DASH;
  return (
    <header className={page}>
      <p className={crumb}>
        <Link className={crumbLink} to="/runs">Runs</Link>
        <span>/</span>
        <span>{ticket}</span>
      </p>
      <div className={titleRow}>
        <h1 className={title} data-testid="run-detail.header.title">{ticket}</h1>
        {run.summary === null ? null : <p className={summary} data-testid="run-detail.header.summary">{run.summary}</p>}
      </div>
      <div className={meta}>
        <span className={identity}>
          <span className={identityKey}>flow</span>
          <span data-testid="run-detail.header.flow">{run.flow ?? DASH}</span>
        </span>
        <span className={identity} data-testid="run-detail.header.tier">{run.tier ?? DASH}</span>
        <span className={badge} data-variant={variant(run.status)} data-testid="run-detail.header.status">{run.status ?? DASH}</span>
        {run.approved_line === null ? null : <span data-testid="run-detail.header.approved">{run.approved_line}</span>}
        <span className={metaItem}>
          <span className={metaKey}>repo</span>
          <span data-testid="run-detail.header.repo">{run.repo ?? DASH}</span>
        </span>
        <span className={metaItem}>
          <span className={metaKey}>run</span>
          <span data-testid="run-detail.header.run">{run.run_id ?? DASH}</span>
        </span>
        <span className={metaItem}>
          <span className={metaKey}>base</span>
          <span data-testid="run-detail.header.base">{run.base_commit ?? DASH}</span>
        </span>
        <span className={metaItem}>
          <span className={metaKey}>config</span>
          <span data-testid="run-detail.header.config">{run.config_hash ?? DASH}</span>
        </span>
        {run.pr === null ? null : (
          <span className={metaItem}>
            {run.pr.url === undefined
              ? <span data-testid="run-detail.header.pr">{`PR #${run.pr.number}`}</span>
              : <a className={prLink} data-testid="run-detail.header.pr" href={run.pr.url}>{`PR #${run.pr.number}`}</a>}
            <span className={draft}>draft</span>
          </span>
        )}
        {planHash === null ? null : <span data-testid="run-detail.header.plan-hash">{planHash}</span>}
      </div>
      <Tabs runId={runId} />
      <div className={tiles}>
        <section className={tile}>
          <p className={tileLabel}>Cost</p>
          <p className={figure} data-testid="run-detail.header.cost">{cost.figure}</p>
          {cost.label === null ? null : <p className={sub} data-testid="run-detail.header.cost-label">{cost.label}</p>}
          {run.totals.detail === null ? null : <p className={sub} data-testid="run-detail.header.cost-detail">{run.totals.detail}</p>}
        </section>
        <section className={tile}>
          <p className={tileLabel}>Duration</p>
          <p className={figure} data-testid="run-detail.header.duration">{run.duration}</p>
          {run.approval_wait === null ? null : (
            <p className={sub} data-testid="run-detail.header.approval-wait">{`incl. ${run.approval_wait} approval wait`}</p>
          )}
        </section>
        <section className={tile}>
          <p className={tileLabel}>Tokens in</p>
          <p className={figure} data-testid="run-detail.header.tokens-in">{tokens(run.totals.input_tokens)}</p>
          {run.totals.cache_read_tokens === null ? null : (
            <p className={sub} data-testid="run-detail.header.cache-read">{`cache read ${tokens(run.totals.cache_read_tokens)}`}</p>
          )}
        </section>
        <section className={tile}>
          <p className={tileLabel}>Tokens out</p>
          <p className={figure} data-testid="run-detail.header.tokens-out">{tokens(run.totals.output_tokens)}</p>
          {run.totals.reasoning_tokens === null ? null : (
            <p className={sub} data-testid="run-detail.header.reasoning">{`reasoning ${tokens(run.totals.reasoning_tokens)}`}</p>
          )}
        </section>
        <section className={tile}>
          <p className={tileLabel}>Fix loops</p>
          <p className={figure} data-testid="run-detail.header.fix-loops">{`${run.fix_loops.count} / ${cap}`}</p>
        </section>
        <section className={tile}>
          <p className={tileLabel}>Steps</p>
          <p className={figure} data-testid="run-detail.header.steps">{`${run.steps.length} steps`}</p>
        </section>
      </div>
    </header>
  );
}
