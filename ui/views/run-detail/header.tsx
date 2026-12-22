import { Link, NavLink, useLocation, useParams } from 'react-router';

import { KpiSub, KpiTile } from '../../components/kpi-tile';
import { StatusBadge } from '../../components/status-badge';
import { TabBar, tabClass } from '../../components/tab-bar';
import type { DetailRun } from '../../hooks/use-run-detail';
import { compactTokens, DASH, splitCost, variant } from '../../format';
import {
  crumb, crumbLink, draft, identity, identityKey, meta, metaItem, metaKey,
  page, prLink, summary, tiles, title, titleRow,
} from './run-detail.css';

function tokens(value: number | null): string {
  return value === null ? DASH : compactTokens(String(Math.trunc(value)));
}

export function Header({ run }: { run: DetailRun }) {
  const { runId = '' } = useParams();
  const { pathname } = useLocation();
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
        <StatusBadge tone={variant(run.status)} size="detail" border="none" dot testId="run-detail.header.status">{run.status ?? DASH}</StatusBadge>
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
      <TabBar active={pathname}>
        <NavLink end className={({ isActive }) => tabClass(isActive)} to={`/runs/${runId}`} data-testid="run-detail.tabs.timeline">Timeline</NavLink>
        <NavLink className={({ isActive }) => tabClass(isActive)} to={`/runs/${runId}/gates`} data-testid="run-detail.tabs.gates">Gates & verifiers</NavLink>
        <NavLink className={({ isActive }) => tabClass(isActive)} to={`/runs/${runId}/events`} data-testid="run-detail.tabs.event-log">Event log</NavLink>
      </TabBar>
      <div className={tiles}>
        <KpiTile variant="run" label="Cost" value={cost.figure} valueTestId="run-detail.header.cost">
          {cost.label === null ? null : <KpiSub variant="run" testId="run-detail.header.cost-label">{cost.label}</KpiSub>}
          {run.totals.detail === null ? null : <KpiSub variant="run" testId="run-detail.header.cost-detail">{run.totals.detail}</KpiSub>}
        </KpiTile>
        <KpiTile variant="run" label="Duration" value={run.duration} valueTestId="run-detail.header.duration">
          {run.approval_wait === null ? null : (
            <KpiSub variant="run" testId="run-detail.header.approval-wait">{`incl. ${run.approval_wait} approval wait`}</KpiSub>
          )}
        </KpiTile>
        <KpiTile variant="run" label="Tokens in" value={tokens(run.totals.input_tokens)} valueTestId="run-detail.header.tokens-in">
          {run.totals.cache_read_tokens === null ? null : (
            <KpiSub variant="run" testId="run-detail.header.cache-read">{`cache read ${tokens(run.totals.cache_read_tokens)}`}</KpiSub>
          )}
        </KpiTile>
        <KpiTile variant="run" label="Tokens out" value={tokens(run.totals.output_tokens)} valueTestId="run-detail.header.tokens-out">
          {run.totals.reasoning_tokens === null ? null : (
            <KpiSub variant="run" testId="run-detail.header.reasoning">{`reasoning ${tokens(run.totals.reasoning_tokens)}`}</KpiSub>
          )}
        </KpiTile>
        <KpiTile variant="run" label="Fix loops" value={`${run.fix_loops.count} / ${cap}`} valueTestId="run-detail.header.fix-loops" />
        <KpiTile variant="run" label="Steps" value={`${run.steps.length} steps`} valueTestId="run-detail.header.steps" />
      </div>
    </header>
  );
}
