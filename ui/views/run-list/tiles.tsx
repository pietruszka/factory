import { matchesStatus } from './display';
import type { ListBody } from '../../hooks/use-run-list';
import { KpiSub, KpiTile } from '../../components/kpi-tile';
import { splitCost } from '../../format';
import { tiles } from './run-list.css';

export function Tiles({ list }: { list: ListBody }) {
  const approval = list.runs.filter((run) => matchesStatus(run.status, 'approval')).length;
  const human = list.runs.filter((run) => run.status === 'needs_human').length;
  const needCount = approval + human;
  const weekCost = splitCost(list.week.cost);
  return (
    <div className={tiles}>
      <KpiTile variant="list" label="Active" value={list.active.count} ariaLabel="Active" testId="run-list.tiles.active" labelTestId="run-list.tiles.active.heading" valueTestId="run-list.tiles.active.count">
        {list.active.count === 1 ? <KpiSub variant="list" testId="run-list.tiles.active.sub">{list.active.status} · {list.active.ticket}</KpiSub> : null}
      </KpiTile>
      <KpiTile variant="list" label="Need you" value={needCount} ariaLabel="Need you" testId="run-list.tiles.need-you" labelTestId="run-list.tiles.need-you.heading" valueTestId="run-list.tiles.need-you.count">
        {needCount !== 0 ? <KpiSub variant="list" testId="run-list.tiles.need-you.sub">approval {approval} · needs_human {human}</KpiSub> : null}
      </KpiTile>
      <KpiTile variant="list" label={`${list.week.count} runs · 7 days`} value={weekCost.figure} ariaLabel="7 days" testId="run-list.tiles.week" labelTestId="run-list.tiles.week.heading" valueTestId="run-list.tiles.week.cost">
        {weekCost.label !== null ? <KpiSub variant="list" testId="run-list.tiles.week.cost-label">{weekCost.label}</KpiSub> : null}
      </KpiTile>
    </div>
  );
}
