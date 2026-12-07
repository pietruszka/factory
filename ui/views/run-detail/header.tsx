import type { DetailRun } from '../../hooks/use-run-detail';
// shortcut: token, cost and badge display live in the run-list folder, move them when a third screen needs them
import { compactTokens, splitCost, variant } from '../run-list/display';
import { badge, figure, meta, page, sub, summary, tile, tileLabel, tiles, title } from './run-detail.css';

const DASH = '\u2013';

function tokens(value: number | null): string {
  return value === null ? DASH : compactTokens(String(Math.trunc(value)));
}

export function Header({ run }: { run: DetailRun }) {
  const cost = splitCost(run.totals.cost);
  const latest = run.approvals[run.approvals.length - 1];
  const planHash = run.status === 'awaiting_approval' ? latest?.plan_hash ?? null : null;
  const cap = run.fix_loops.cap === null ? DASH : String(run.fix_loops.cap);
  return (
    <header className={page}>
      <h1 className={title} data-testid="run-detail.header.title">{run.ticket ?? DASH}</h1>
      {run.summary === null ? null : <p className={summary} data-testid="run-detail.header.summary">{run.summary}</p>}
      <div className={meta}>
        <span data-testid="run-detail.header.flow">{run.flow ?? DASH}</span>
        <span data-testid="run-detail.header.tier">{run.tier ?? DASH}</span>
        <span className={badge} data-variant={variant(run.status)} data-testid="run-detail.header.status">{run.status ?? DASH}</span>
        <span data-testid="run-detail.header.repo">{run.repo ?? DASH}</span>
        <span data-testid="run-detail.header.run">{run.run_id ?? DASH}</span>
        <span data-testid="run-detail.header.base">{run.base_commit ?? DASH}</span>
        <span data-testid="run-detail.header.config">{run.config_hash ?? DASH}</span>
        {run.pr === null ? null : run.pr.url === undefined
          ? <span data-testid="run-detail.header.pr">{`PR #${run.pr.number}`}</span>
          : <a data-testid="run-detail.header.pr" href={run.pr.url}>{`PR #${run.pr.number}`}</a>}
        {planHash === null ? null : <span data-testid="run-detail.header.plan-hash">{planHash}</span>}
      </div>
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
