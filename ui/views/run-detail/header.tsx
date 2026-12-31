import { useLocation } from 'react-router';

import { KpiSub, KpiTile } from '../../components/kpi-tile';
import { Breadcrumb, MetaItem, PageHeader } from '../../components/page-header';
import { StatusBadge } from '../../components/status-badge';
import { TabBar, TabLink } from '../../components/tab-bar';
import type { DetailRun } from '../../hooks/use-run-detail';
import { DASH, fixLoopCount, runTicket, span, splitCost, tokenCount, variant } from '../../format';
import { FlowBadge } from './flow-badge';
import { PrLink } from './pr-link';
import {
  draft, page, reviewGood, reviewWarn, tiles,
} from './run-detail.css';

/** `review-1 52s · filter-1 31s`, the latest attempt of each step. */
function stepSpans(steps: DetailRun['steps']): string {
  const latest = new Map(steps.map((item) => [item.step, item] as const));
  return [...latest].map(([name, item]) => `${name} ${span(item.started_at, item.ended_at)}`).join(' \u00b7 ');
}

export function Header({ run }: { run: DetailRun }) {
  const { pathname } = useLocation();
  const cost = splitCost(run.totals.cost);
  const latest = run.approvals[run.approvals.length - 1];
  const planHash = run.status === 'awaiting_approval' ? latest?.plan_hash ?? null : null;
  const flowF = run.flow === 'F';
  const review = run.review;
  const prNumber = run.pr?.number ?? review?.pr_number ?? null;
  const prUrl = run.pr === null ? review?.pr_url ?? undefined : run.pr.url;
  const ticket = runTicket(run);
  const summary = run.summary === null ? undefined
    : review?.pr_number == null ? run.summary : `Review PR #${review.pr_number} \u00b7 ${run.summary}`;
  const { parts } = run;
  const current = parts.find((part) => part.state !== 'done' && part.state !== 'pending');
  const prs = parts.flatMap((part) => part.pr ?? []);
  const running = run.steps.find((step) => step.status === 'running');
  // The tile counts gate and verifier fixes, so a review fix is not one of its lines.
  const loops = (parts.length > 0 ? [] : run.flow_state?.steps ?? []).flatMap(({ id, used }) =>
    used !== null && used > 0 && (id === 'fix' || id === 'verify-fix') ? [`${used} used in ${id === 'fix' ? 'gating' : 'verifying'}`] : []);
  return (
    <header className={page}>
      <Breadcrumb items={[{ label: 'Runs', to: '/runs' }, { label: ticket }]} />
      <PageHeader title={ticket} titleTestId="run-detail.header.title" summary={summary} summaryTestId="run-detail.header.summary">
        <FlowBadge run={run} />
        <StatusBadge tone={variant(run.status)} size="detail" dot testId="run-detail.header.status">{run.status ?? DASH}</StatusBadge>
        {run.stale ? <span data-testid="run-detail.header.stale">process gone</span> : null}
        {run.status === 'awaiting_mockup_approval' ? <span data-testid="run-detail.header.pause">{'paused \u00b7 0 tokens'}</span> : null}
        {run.status === 'changes_requested' ? <span data-testid="run-detail.header.pause">revising</span> : null}
        {run.approved_line === null ? null : <span data-testid="run-detail.header.approved">{run.approved_line}</span>}
        <MetaItem label="repo">
          <span data-testid="run-detail.header.repo">{run.repo ?? DASH}</span>
        </MetaItem>
        <MetaItem label="run">
          <span data-testid="run-detail.header.run">{run.run_id}</span>
        </MetaItem>
        <MetaItem label={flowF ? 'head' : 'base'}>
          <span data-testid="run-detail.header.base">{(flowF ? run.base_commit?.slice(0, 7) : run.base_commit) ?? DASH}</span>
        </MetaItem>
        {flowF ? null : (
          <MetaItem label="config">
            <span data-testid="run-detail.header.config">{run.config_hash ?? DASH}</span>
          </MetaItem>
        )}
        {current === undefined ? null : (
          <MetaItem label="part">
            <span data-testid="run-detail.header.part">{`${current.part} of ${current.total} \u00b7 ${current.title}`}</span>
          </MetaItem>
        )}
        {prs.length < 2 ? null : (
          <MetaItem label="PRs">
            {prs.map((pr) => <PrLink key={pr.number} pr={pr} testId={`run-detail.header.pr.${pr.number}`}>{`#${pr.number}`}</PrLink>)}
            <span className={draft}>draft</span>
          </MetaItem>
        )}
        {prs.length > 1 || prNumber === null ? null : (
          <MetaItem>
            <PrLink pr={{ url: prUrl }} testId="run-detail.header.pr">{`PR #${prNumber}`}</PrLink>
            {flowF ? null : <span className={draft}>draft</span>}
          </MetaItem>
        )}
        {review?.verdict == null ? null : (
          <MetaItem label="suggested verdict">
            <span className={review.verdict === 'approve' ? reviewGood : reviewWarn} data-testid="run-detail.header.verdict">
              {review.verdict === 'approve' ? 'approve' : 'request changes'}
            </span>
          </MetaItem>
        )}
        {planHash === null ? null : <span data-testid="run-detail.header.plan-hash">{planHash}</span>}
      </PageHeader>
      <TabBar active={pathname}>
        <TabLink end to={`/runs/${run.run_id}`} testId="run-detail.tabs.timeline">Timeline</TabLink>
        {run.flow === 'C' ? <TabLink to={`/runs/${run.run_id}/refinement`} testId="run-detail.tabs.refinement">Refinement</TabLink> : null}
        <TabLink to={`/runs/${run.run_id}/gates`} testId="run-detail.tabs.gates">Gates & verifiers</TabLink>
        {flowF ? <TabLink to={`/runs/${run.run_id}/review`} testId="run-detail.tabs.review">Review</TabLink> : null}
        <TabLink to={`/runs/${run.run_id}/events`} testId="run-detail.tabs.event-log">Event log</TabLink>
        <TabLink to={`/runs/${run.run_id}/flow`} testId="run-detail.tabs.flow">Flow</TabLink>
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
        <KpiTile variant="run" label="Tokens in" value={tokenCount(run.totals.input_tokens)} valueTestId="run-detail.header.tokens-in">
          {run.totals.cache_read_tokens === null ? null : (
            <KpiSub variant="run" testId="run-detail.header.cache-read">{`cache read ${tokenCount(run.totals.cache_read_tokens)}`}</KpiSub>
          )}
        </KpiTile>
        <KpiTile variant="run" label="Tokens out" value={tokenCount(run.totals.output_tokens)} valueTestId="run-detail.header.tokens-out">
          {run.totals.reasoning_tokens === null ? null : (
            <KpiSub variant="run" testId="run-detail.header.reasoning">{`reasoning ${tokenCount(run.totals.reasoning_tokens)}`}</KpiSub>
          )}
        </KpiTile>
        <KpiTile variant="run" label="Fix loops" value={parts.length > 0 ? String(run.fix_loops.count) : fixLoopCount(run.fix_loops)} valueTestId="run-detail.header.fix-loops">
          {parts.length > 0 ? <KpiSub variant="run" testId="run-detail.header.fix-loops-cap">{`max ${run.fix_loops.cap ?? DASH} per part`}</KpiSub> : null}
          {loops.map((line) => <KpiSub key={line} variant="run">{line}</KpiSub>)}
        </KpiTile>
        <KpiTile variant="run" label="Steps" value={`${run.steps.length} steps`} valueTestId="run-detail.header.steps">
          {running === undefined || run.stale ? null : <KpiSub variant="run" testId="run-detail.header.running-step">{`${running.step} running`}</KpiSub>}
        </KpiTile>
      </div>
    </header>
  );
}
