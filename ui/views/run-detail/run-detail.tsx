import { useParams, useSearchParams } from 'react-router';

import { useRunDetail } from '../../hooks/use-run-detail';
import { useRunEvents } from '../../hooks/use-run-events';
import { useRunList } from '../../hooks/use-run-list';
import { Chooser } from './chooser';
import { EventLog } from './event-log';
import { Header } from './header';
import { Steps } from './steps';
import { Timeline } from './timeline';

export function RunDetail() {
  const { ticket = '' } = useParams();
  const [search] = useSearchParams();
  const requested = search.get('run');
  const runList = useRunList();
  const rows = (runList.data?.runs ?? []).filter((run) => run.ticket === ticket);
  const matched = requested === null ? undefined : rows.find((run) => run.run_id === requested);
  const runId = matched?.run_id ?? (rows.length === 1 && requested === null ? rows[0]?.run_id ?? null : null);
  const runDetail = useRunDetail(runId);
  const runEvents = useRunEvents(runId);
  if (runList.data === undefined) return <p>Loading</p>;
  if (rows.length === 0) return <p data-testid="run-detail.empty">No run for {ticket}</p>;
  if (runId === null) return <Chooser ticket={ticket} runs={rows} />;
  const run = runDetail.data?.run;
  if (run == null) return <p>Loading</p>;
  return (
    <>
      <Header run={run} />
      <Timeline run={run} />
      <Steps run={run} />
      {runEvents.data === undefined ? <p>Loading</p> : (
        <EventLog events={runEvents.data.events} gaps={run.gaps} approvals={run.approvals} />
      )}
    </>
  );
}
