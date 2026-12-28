import { Outlet, useParams } from 'react-router';

import { QueryState } from '../../components/empty-state';
import { useRun, type RunOutlet } from '../../hooks/use-run';
import { useRunDetail } from '../../hooks/use-run-detail';
import { useRunEvents } from '../../hooks/use-run-events';
import { EventLog } from './event-log';
import { Gaps } from './gaps';
import { Header } from './header';
import { LiveProcesses } from './process';
import { Steps } from './steps';
import { Timeline } from './timeline';
import { WorktreeStrip } from './worktree';

export function RunDetail() {
  const { runId = '' } = useParams();
  const id = runId === '' ? null : runId;
  const runDetail = useRunDetail(id);
  if (runDetail.isError && runDetail.data === undefined) return <QueryState error testId="run-detail.error">could not load run</QueryState>;
  if (runDetail.data === undefined) return <QueryState>Loading</QueryState>;
  const run = runDetail.data.run;
  if (run == null) return <p data-testid="run-detail.empty">run not found</p>;
  return (
    <>
      <Header run={run} />
      <WorktreeStrip run={run} />
      <Outlet context={{ run } satisfies RunOutlet} />
    </>
  );
}

export function RunTimeline() {
  const run = useRun();
  // Keeps the events query warm on Timeline. The log renders on /events.
  useRunEvents(run.run_id, run.status);
  return (
    <>
      <Gaps gaps={run.gaps} />
      <LiveProcesses processes={run.processes} />
      <Timeline run={run} />
      <Steps run={run} />
    </>
  );
}

export function RunEvents() {
  const run = useRun();
  const runEvents = useRunEvents(run.run_id, run.status);
  if (runEvents.isError && runEvents.data === undefined) return <QueryState error testId="run-detail.events.error">could not load events</QueryState>;
  if (runEvents.data === undefined) return <QueryState>Loading</QueryState>;
  return <EventLog events={runEvents.data.events} gaps={run.gaps} approvals={run.approvals} />;
}
