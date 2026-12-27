import { NavLink, useLocation, useParams } from 'react-router';

import { KpiSub, KpiTile } from '../../components/kpi-tile';
import { Breadcrumb, metaItem, metaKey, PageHeader } from '../../components/page-header';
import { StatusBadge } from '../../components/status-badge';
import { TabBar, tabClass } from '../../components/tab-bar';
import type { DetailRun } from '../../hooks/use-run-detail';
import { compactTokens, DASH, span, splitCost, variant } from '../../format';
import {
  draft, identity, identityKey, page, prLink, reviewGood, reviewWarn, tiles,
} from './run-detail.css';

/** `review-1 52s · filter-1 31s`, the latest attempt of each step. */
function stepSpans(steps: DetailRun['steps']): string {
  const latest = new Map(steps.flatMap((item) => (item.step === null ? [] : [[item.step, item] as const])));
  return [...latest].map(([name, item]) => `${name} ${span(item.started_at, item.ended_at)}`).join(' \u00b7 ');
}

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
  const flowF = run.flow === 'F';
  const review = run.review;
  const prNumber = run.pr?.number ?? review?.pr_number ?? null;
  const prUrl = run.pr === null ? review?.pr_url ?? undefined : run.pr.url;
  // Flow F is keyed by the pull request URL, so its ticket key comes from the review.
  const ticket = review?.ticket ?? run.ticket ?? DASH;
  const summary = run.summary === null ? undefined
    : review?.pr_number == null ? run.summary : `Review PR #${review.pr_number} \u00b7 ${run.summary}`;
  return (
    <header className={page}>
      <Breadcrumb items={[{ label: 'Runs', to: '/runs' }, { label: ticket }]} />
      <PageHeader title={ticket} titleTestId="run-detail.header.title" summary={summary} summaryTestId="run-detail.header.summary">
        <span className={identity}>
          <span className={identityKey}>flow</span>
          <span data-testid="run-detail.header.flow">{run.flow ?? DASH}</span>
        </span>
        <span className={identity} data-testid="run-detail.header.tier">{run.tier ?? DASH}</span>
        <StatusBadge tone={variant(run.status)} size="detail" dot testId="run-detail.header.status">{run.status ?? DASH}</StatusBadge>
        {run.status === 'awaiting_mockup_approval' ? <span data-testid="run-detail.header.pause">{'paused \u00b7 0 tokens'}</span> : null}
        {run.status === 'changes_requested' ? <span data-testid="run-detail.header.pause">revising</span> : null}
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
          <span className={metaKey}>{flowF ? 'head' : 'base'}</span>
          <span data-testid="run-detail.header.base">{(flowF ? run.base_commit?.slice(0, 7) : run.base_commit) ?? DASH}</span>
        </span>
        {flowF ? null : (
          <span className={metaItem}>
            <span className={metaKey}>config</span>
            <span data-testid="run-detail.header.config">{run.config_hash ?? DASH}</span>
          </span>
        )}
        {prNumber === null ? null : (
          <span className={metaItem}>
            {prUrl === undefined
              ? <span data-testid="run-detail.header.pr">{`PR #${prNumber}`}</span>
              : <a className={prLink} data-testid="run-detail.header.pr" href={prUrl}>{`PR #${prNumber}`}</a>}
            {flowF ? null : <span className={draft}>draft</span>}
          </span>
        )}
        {review?.verdict == null ? null : (
          <span className={metaItem}>
            <span className={metaKey}>suggested verdict</span>
            <span className={review.verdict === 'approve' ? reviewGood : reviewWarn} data-testid="run-detail.header.verdict">
              {review.verdict === 'approve' ? 'approve' : 'request changes'}
            </span>
          </span>
        )}
        {planHash === null ? null : <span data-testid="run-detail.header.plan-hash">{planHash}</span>}
      </PageHeader>
      <TabBar active={pathname}>
        <NavLink end className={({ isActive }) => tabClass(isActive)} to={`/runs/${runId}`} data-testid="run-detail.tabs.timeline">Timeline</NavLink>
        {run.flow === 'C' ? <NavLink className={({ isActive }) => tabClass(isActive)} to={`/runs/${runId}/refinement`} data-testid="run-detail.tabs.refinement">Refinement</NavLink> : null}
        <NavLink className={({ isActive }) => tabClass(isActive)} to={`/runs/${runId}/gates`} data-testid="run-detail.tabs.gates">Gates & verifiers</NavLink>
        {flowF ? <NavLink className={({ isActive }) => tabClass(isActive)} to={`/runs/${runId}/review`} data-testid="run-detail.tabs.review">Review</NavLink> : null}
        <NavLink className={({ isActive }) => tabClass(isActive)} to={`/runs/${runId}/events`} data-testid="run-detail.tabs.event-log">Event log</NavLink>
      </TabBar>
      <div className={tiles}>
        <KpiTile variant="run" label="Cost" value={cost.figure} valueTestId="run-detail.header.cost">
          {cost.label === null ? null : <KpiSub variant="run" testId="run-detail.header.cost-label">{cost.label}</KpiSub>}
          {run.totals.detail === null ? null : <KpiSub variant="run" testId="run-detail.header.cost-detail">{run.totals.detail}</KpiSub>}
        </KpiTile>
        <KpiTile variant="run" label="Duration" value={run.duration} valueTestId="run-detail.header.duration">
          {flowF && run.steps.length > 0 ? <KpiSub variant="run" testId="run-detail.header.step-durations">{stepSpans(run.steps)}</KpiSub> : null}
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
