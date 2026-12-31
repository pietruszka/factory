import { useLocation } from 'react-router';

import { TabBar, TabLink } from '../../components/tab-bar';
import type { DetailRun } from '../../hooks/use-run-detail';

export function RunTabs({ run }: { run: DetailRun }) {
  const { pathname } = useLocation();
  return (
    <TabBar active={pathname}>
      <TabLink end to={`/runs/${run.run_id}`} testId="run-detail.tabs.timeline">Timeline</TabLink>
      {run.flow === 'C' ? <TabLink to={`/runs/${run.run_id}/refinement`} testId="run-detail.tabs.refinement">Refinement</TabLink> : null}
      <TabLink to={`/runs/${run.run_id}/gates`} testId="run-detail.tabs.gates">Gates & verifiers</TabLink>
      {run.flow === 'F' ? <TabLink to={`/runs/${run.run_id}/review`} testId="run-detail.tabs.review">Review</TabLink> : null}
      <TabLink to={`/runs/${run.run_id}/events`} testId="run-detail.tabs.event-log">Event log</TabLink>
      <TabLink to={`/runs/${run.run_id}/flow`} testId="run-detail.tabs.flow">Flow</TabLink>
    </TabBar>
  );
}
