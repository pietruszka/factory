import { useState } from 'react';
import { useParams } from 'react-router';

import { useRunDetail } from '../../hooks/use-run-detail';
import { useRunEvents } from '../../hooks/use-run-events';
import { GateEvidence } from '../gate-evidence/gate-evidence';
import { EventLog } from './event-log';
import { Gaps } from './gaps';
import { Header } from './header';
import { LiveProcesses } from './process';
import { Steps } from './steps';
import { Timeline } from './timeline';

export function RunDetail() {
  const { runId = '' } = useParams();
  const id = runId === '' ? null : runId;
  const [tab, setTab] = useState<'timeline' | 'gates'>('timeline');
  const runDetail = useRunDetail(id);
  const runEvents = useRunEvents(id, runDetail.data?.run?.status ?? null);
  if (runDetail.isError && runDetail.data === undefined) return <p data-testid="run-detail.error">could not load run</p>;
  if (runDetail.data === undefined) return <p>Loading</p>;
  const run = runDetail.data.run;
  if (run == null) return <p data-testid="run-detail.empty">run not found</p>;
  return (
    <>
      <Header run={run} tab={tab} onTab={setTab} />
      {tab === 'gates' && id !== null ? <GateEvidence runId={id} status={run.status} /> : (
        <>
          <Gaps gaps={run.gaps} />
          <LiveProcesses processes={run.processes} />
          <Timeline run={run} />
          <Steps run={run} />
          {runEvents.isError && runEvents.data === undefined
            ? <p data-testid="run-detail.events.error">could not load events</p>
            : runEvents.data === undefined
              ? <p>Loading</p>
              : <EventLog events={runEvents.data.events} gaps={run.gaps} approvals={run.approvals} />}
        </>
      )}
    </>
  );
}
