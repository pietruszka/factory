import { EmptyPanel } from '../../components/empty-state';
import { useRun } from '../../hooks/use-run';
import { flowView } from '../../lib/flow';
import { flowTab } from './flow.css';
import { FlowMap } from './flow-map';
import { FlowStop } from './flow-stop';

/** The Flow tab. */
export function RunFlow() {
  const run = useRun();
  const view = flowView(run);
  if (view === null) return <EmptyPanel title="No flow map" why="Factory has no steps to show for the flow of this run." testId="run-detail.flow.empty" />;
  return (
    <div className={flowTab}>
      <FlowStop run={run} view={view} />
      <FlowMap run={run} view={view} />
    </div>
  );
}
