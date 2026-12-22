import { LuSearch } from 'react-icons/lu';

import { FilterChip } from '../../components/filter-chip';
import {
  FLOWS,
  matchesStatus,
  STATUS_CHIPS,
  type ChipTone,
  type ListRun,
} from './display';
import {
  chipCount,
  chips,
  dot,
  dotTone,
  filterCluster,
  filterLabel,
  filters,
  search,
  searchIcon,
  searchWrap,
} from './run-list.css';

function Chip({
  pressed,
  label,
  count,
  tone,
  testId,
  onClick,
}: {
  pressed: boolean;
  label: string;
  count: number;
  tone?: ChipTone;
  testId: string;
  onClick: () => void;
}) {
  return (
    <FilterChip variant="list" pressed={pressed} ariaLabel={label} testId={testId} onClick={onClick}>
      {tone !== undefined ? <span className={`${dot} ${dotTone[tone]}`} /> : null}
      <span aria-hidden="true">{label}</span>
      <span className={chipCount} aria-hidden="true">{count}</span>
    </FilterChip>
  );
}

export function Filters({
  runs,
  flowFilter,
  statusFilter,
  query,
  onFilter,
  onQuery,
}: {
  runs: ListRun[];
  flowFilter: string;
  statusFilter: string;
  query: string;
  onFilter: (flow: string, status: string) => void;
  onQuery: (query: string) => void;
}) {
  const presentFlows = FLOWS.filter((item) => runs.some((run) => run.flow === item));
  return (
    <div className={filters}>
      <div className={filterCluster}>
        <span className={filterLabel}>Flow</span>
        <div className={chips} role="group" aria-label="Flow">
          <Chip pressed={flowFilter === 'all'} label="All" count={runs.length} testId="run-list.filters.flow.all" onClick={() => onFilter('all', statusFilter)} />
          {presentFlows.map((item) => (
            <Chip
              key={item}
              pressed={flowFilter === item}
              label={item}
              count={runs.filter((run) => run.flow === item).length}
              testId={`run-list.filters.flow.${item}`}
              onClick={() => onFilter(item, statusFilter)}
            />
          ))}
        </div>
      </div>
      <div className={filterCluster}>
        <span className={filterLabel}>Status</span>
        <div className={chips} role="group" aria-label="Status">
          {STATUS_CHIPS.map((item) => (
            <Chip
              key={item.id}
              pressed={statusFilter === item.id}
              label={item.label}
              count={runs.filter((run) => matchesStatus(run.status, item.id)).length}
              tone={'tone' in item ? item.tone : undefined}
              testId={`run-list.filters.status.${item.id}`}
              onClick={() => onFilter(flowFilter, item.id)}
            />
          ))}
        </div>
      </div>
      <label className={searchWrap}>
        <LuSearch className={searchIcon} size={12} aria-hidden />
        <input className={search} aria-label="Search" data-testid="run-list.filters.search" placeholder="Ticket or PR…" value={query} onChange={(event) => onQuery(event.target.value)} />
      </label>
    </div>
  );
}
