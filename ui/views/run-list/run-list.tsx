import { useState } from 'react';
import { useSearchParams } from 'react-router';

import { QueryGate, QueryState } from '../../components/empty-state';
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

  const heading = (
    <div>
      <p className={eyebrow}>Inspector · read-only</p>
      <h1 className={title}>Runs</h1>
      <p className={lede}>Every run in factory.db and runs/ under the factory home, newest first. Nothing here changes a run, a file, a PR or Jira.</p>
    </div>
  );
  // A failed first load keeps the heading over its error line.
  if (runList.isError && list === undefined) {
    return (
      <>
        <div className={headingRow}>{heading}</div>
        <QueryState error testId="run-list.error">could not load runs</QueryState>
      </>
    );
  }

  return (
    <QueryGate query={runList} what="runs" testId="run-list.error" ready={!serverPending}>
      {(loaded) => {
        const runs = loaded.runs;
        const shown = runs.filter((run) => {
          if (flowFilter !== 'all' && run.flow !== flowFilter) return false;
          if (!matchesStatus(run.status, statusFilter)) return false;
          if (!matchesSearch(run, query)) return false;
          return true;
        });
        return (
          <>
            <div className={headingRow}>
              {heading}
              <Tiles list={loaded} />
            </div>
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
              <span data-testid="run-list.footer.line">{footerLeft(loaded, server, shown.length)}</span>
              <span data-testid="run-list.footer.note">No buttons here change runs, files, PRs or Jira.</span>
            </footer>
          </>
        );
      }}
    </QueryGate>
  );
}
