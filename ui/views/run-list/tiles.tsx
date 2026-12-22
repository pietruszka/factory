import type { ListBody } from '../../hooks/use-run-list';
import { splitCost } from '../../format';
import { tile, tileCount, tileHeading, tileSub, tiles } from './run-list.css';

export function Tiles({ list }: { list: ListBody }) {
  const approval = list.runs.filter((run) => run.status === 'awaiting_approval').length;
  const human = list.runs.filter((run) => run.status === 'needs_human').length;
  const needCount = approval + human;
  const weekCost = splitCost(list.week.cost);
  return (
    <div className={tiles}>
      <section className={tile} aria-label="Active" data-testid="run-list.tiles.active">
        <h2 className={tileHeading} data-testid="run-list.tiles.active.heading">Active</h2>
        <p className={tileCount} data-testid="run-list.tiles.active.count">{list.active.count}</p>
        {list.active.count === 1 ? <p className={tileSub} data-testid="run-list.tiles.active.sub">{list.active.status} · {list.active.ticket}</p> : null}
      </section>
      <section className={tile} aria-label="Need you" data-testid="run-list.tiles.need-you">
        <h2 className={tileHeading} data-testid="run-list.tiles.need-you.heading">Need you</h2>
        <p className={tileCount} data-testid="run-list.tiles.need-you.count">{needCount}</p>
        {needCount !== 0 ? <p className={tileSub} data-testid="run-list.tiles.need-you.sub">approval {approval} · needs_human {human}</p> : null}
      </section>
      <section className={tile} aria-label="7 days" data-testid="run-list.tiles.week">
        <h2 className={tileHeading} data-testid="run-list.tiles.week.heading">{list.week.count} runs · 7 days</h2>
        <p className={tileCount} data-testid="run-list.tiles.week.cost">{weekCost.figure}</p>
        {weekCost.label !== null ? <p className={tileSub} data-testid="run-list.tiles.week.cost-label">{weekCost.label}</p> : null}
      </section>
    </div>
  );
}
