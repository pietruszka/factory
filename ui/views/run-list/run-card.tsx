import { Link } from 'react-router';

import { StatusBadge } from '../../components/status-badge';
import { compactTokens, DASH, splitCost, variant } from '../../format';
import {
  cardKey,
  cardTestId,
  LANE_LABEL,
  LANES,
  metaLine,
  statusLine,
  titleOf,
  type ListRun,
} from './display';
import {
  card,
  cards,
  cardTitle,
  fixLoops,
  flow,
  flowCol,
  flowEmpty,
  identity,
  lane,
  laneBar,
  laneBlock,
  lanes,
  laneState,
  meta,
  metric,
  metricLabel,
  repo,
  statusBlock,
  subline,
  summary,
  tier,
  titleLine,
} from './run-list.css';

export function RunCards({ runs }: { runs: ListRun[] }) {
  return (
    <div className={cards}>
      {runs.map((run) => <RunCard key={cardKey(run)} run={run} />)}
    </div>
  );
}

function RunCard({ run }: { run: ListRun }) {
  const line = statusLine(run);
  const clock = metaLine(run);
  const cost = splitCost(run.cost);
  const kind = variant(run.status);
  const id = cardTestId(run);
  const live = kind === 'live' ? 'true' : undefined;
  const body = (
    <>
      <div className={flowCol}>
        <p className={run.flow === null ? `${flow} ${flowEmpty}` : flow} data-testid={`${id}.flow`}>{run.flow ?? DASH}</p>
        {run.tier !== null ? <p className={tier} data-tier={run.tier} data-testid={`${id}.tier`}>{run.tier}</p> : null}
      </div>
      <div className={identity}>
        <div className={titleLine}>
          <h2 className={cardTitle} data-testid={`${id}.title`}>{titleOf(run)}</h2>
          {run.repo !== null ? <span className={repo} data-testid={`${id}.repo`}>{run.repo}</span> : null}
        </div>
        {run.summary !== null ? <p className={summary} data-testid={`${id}.summary`}>{run.summary}</p> : null}
        {clock !== null ? <p className={meta} data-testid={`${id}.meta`}>{clock}</p> : null}
      </div>
      <div className={laneBlock}>
        {run.fix_loops.cap !== null ? <p className={fixLoops} data-testid={`${id}.fix-loops`}>{`fix loops ${run.fix_loops.count}${run.fix_loops.per_part ? '' : `/${run.fix_loops.cap}`}`}</p> : null}
        <ul className={lanes}>
          {LANES.map((name) => (
            <li key={name} className={lane} data-state={run.lanes[name]} data-testid={`${id}.lane.${name}`}>
              <span className={`${laneBar} ${laneState[run.lanes[name]]}`} />
              {LANE_LABEL[name]}
            </li>
          ))}
        </ul>
      </div>
      <div className={statusBlock}>
        <StatusBadge as="p" tone={kind} size="list" dot testId={`${id}.status`}>{run.status}</StatusBadge>
        {line !== null ? <p className={subline} data-testid={`${id}.subline`}>{line}</p> : null}
      </div>
      <div>
        <p className={metric} data-testid={`${id}.cost`}>{cost.figure}</p>
        {cost.label !== null ? <p className={metricLabel} data-testid={`${id}.cost-label`}>{cost.label}</p> : null}
      </div>
      <p className={metric} data-testid={`${id}.duration`}>{run.duration}</p>
      <p className={metric} data-testid={`${id}.tokens`}>{compactTokens(run.tokens)}</p>
    </>
  );
  if (run.run_id === null) {
    return (
      <article className={card} aria-label="" data-testid={id} data-live={live}>
        {body}
      </article>
    );
  }
  return (
    <Link className={card} to={`/runs/${run.run_id}`} aria-label={run.ticket ?? run.run_id} data-testid={id} data-live={live}>
      {body}
    </Link>
  );
}
