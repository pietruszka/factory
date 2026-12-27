import { Navigate, Outlet, useOutletContext, useParams } from 'react-router';

import { QueryState } from '../../components/empty-state';
import { useRunDetail, type DetailRun } from '../../hooks/use-run-detail';
import { useRunEvents } from '../../hooks/use-run-events';
import { GateEvidence } from '../gate-evidence/gate-evidence';
import { EventLog } from './event-log';
import { Gaps } from './gaps';
import { Header } from './header';
import { LiveProcesses } from './process';
import { Refinement } from './refinement';
import { ReviewDraft } from './review';
import { Steps } from './steps';
import { Timeline } from './timeline';
import { WorktreeStrip } from './worktree';

interface RunOutlet {
  run: DetailRun;
}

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
      <Outlet context={{ run }} />
    </>
  );
}

export function RunTimeline() {
  const { run } = useOutletContext<RunOutlet>();
  const { runId = '' } = useParams();
  const id = runId === '' ? null : runId;
  // Keeps the events query warm on Timeline. The log renders on /events.
  useRunEvents(id, run.status);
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
  const { run } = useOutletContext<RunOutlet>();
  const { runId = '' } = useParams();
  const id = runId === '' ? null : runId;
  const runEvents = useRunEvents(id, run.status);
  if (runEvents.isError && runEvents.data === undefined) return <QueryState error testId="run-detail.events.error">could not load events</QueryState>;
  if (runEvents.data === undefined) return <QueryState>Loading</QueryState>;
  return <EventLog events={runEvents.data.events} gaps={run.gaps} approvals={run.approvals} />;
}

export function RunRefinement() {
  const { run } = useOutletContext<RunOutlet>();
  const { runId = '' } = useParams();
  if (runId === '') return null;
  return <Refinement runId={runId} run={run} />;
}

export function RunGates() {
  const { run } = useOutletContext<RunOutlet>();
  const { runId = '' } = useParams();
  if (runId === '') return null;
  return <GateEvidence runId={runId} status={run.status} />;
}

export function RunReview() {
  const { run } = useOutletContext<RunOutlet>();
  const { runId = '' } = useParams();
  if (run.review === null) return <Navigate to={`/runs/${runId}`} replace />;
  return <ReviewDraft review={run.review} runId={runId} />;
}
