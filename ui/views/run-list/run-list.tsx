import { useState } from 'react';
import { useSearchParams } from 'react-router';

import { QueryState } from '../../components/empty-state';
import { useServer } from '../../hooks/use-server';
import { useRunList } from '../../hooks/use-run-list';
import { footerLeft, matchesSearch, matchesStatus } from './display';
import { Filters } from './filters';
import { RunCards } from './run-card';
import {
  columns,
  eyebrow,
  footer,
  headingRow,
  lede,
  runHeading,
  title,
} from './run-list.css';
import { Tiles } from './tiles';

export function RunList() {
  const [params, setSearchParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const runList = useRunList();
  const serverInfo = useServer();
  const list = runList.data;
  const server = serverInfo.data?.server;
  const serverPending = server === undefined && !serverInfo.isError;
  const flowFilter = params.get('flow') ?? 'all';
  const statusFilter = params.get('status') ?? 'all';

  function write(nextFlow: string, nextStatus: string) {
    setSearchParams(new URLSearchParams([['flow', nextFlow], ['status', nextStatus]]));
  }

  const runs = list?.runs ?? [];
  const shown = runs.filter((run) => {
    if (flowFilter !== 'all' && run.flow !== flowFilter) return false;
    if (!matchesStatus(run.status, statusFilter)) return false;
    if (!matchesSearch(run, query)) return false;
    return true;
  });

  return (
    <>
      <div className={headingRow}>
        <div>
          <p className={eyebrow}>Inspector · read-only</p>
          <h1 className={title}>Runs</h1>
          <p className={lede}>Every run in ~/.factory/factory.db and runs/, newest first. Nothing here changes a run, a file, a PR or Jira.</p>
        </div>
        {list === undefined ? null : <Tiles list={list} />}
      </div>
      {runList.isError && list === undefined ? (
        <QueryState error testId="run-list.error">could not load runs</QueryState>
      ) : list === undefined || serverPending ? <QueryState>Loading</QueryState> : (
        <>
          <Filters
            runs={runs}
            flowFilter={flowFilter}
            statusFilter={statusFilter}
            query={query}
            onFilter={write}
            onQuery={setQuery}
          />
          <div className={columns} aria-hidden="true">
            <span className={runHeading}>Run</span>
            <span>Role lanes</span>
            <span>Status</span>
            <span>Cost</span>
            <span>Duration</span>
            <span>Tokens</span>
          </div>
          <RunCards runs={shown} />
          <footer className={footer} data-testid="run-list.footer">
            <span data-testid="run-list.footer.line">{footerLeft(list, server, shown.length)}</span>
            <span data-testid="run-list.footer.note">No buttons here change runs, files, PRs or Jira.</span>
          </footer>
        </>
      )}
    </>
  );
}
