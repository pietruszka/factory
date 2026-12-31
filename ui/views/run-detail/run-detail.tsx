import { Outlet, useParams } from 'react-router';

import { EditorProvider } from '../../components/editor-link';
import { QueryGate } from '../../components/empty-state';
import { useRun, type RunOutlet } from '../../hooks/use-run';
import { useRunDetail } from '../../hooks/use-run-detail';
import { useRunEvents } from '../../hooks/use-run-events';
import { useServer } from '../../hooks/use-server';
import { EventLog } from './event-log';
import { Gaps } from './gaps';
import { Header } from './header';
import { LiveProcesses } from './process';
import { RunTabs } from './run-tabs';
import { Steps } from './steps';
import { Timeline } from './timeline';
import { WorktreeStrip } from './worktree';

export function RunDetail() {
  const { runId = '' } = useParams();
  const id = runId === '' ? null : runId;
  const runDetail = useRunDetail(id);
  const serverInfo = useServer();
  if (runDetail.data === undefined) return <QueryGate query={runDetail} what="run" testId="run-detail.error" />;
  const run = runDetail.data.run;
  if (run == null) return <p data-testid="run-detail.empty">run not found</p>;
  return (
    <QueryGate query={runDetail} what="run" testId="run-detail.error">
      {() => (
        <EditorProvider editor={serverInfo.data?.server.editor} run={run}>
          <Header run={run} />
          <WorktreeStrip run={run} />
          <RunTabs run={run} />
          <Outlet context={{ run } satisfies RunOutlet} />
        </EditorProvider>
      )}
    </QueryGate>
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
  return (
    <QueryGate query={runEvents} what="events" testId="run-detail.events.error">
      {({ events }) => <EventLog events={events} gaps={run.gaps} approvals={run.approvals} />}
    </QueryGate>
  );
}
