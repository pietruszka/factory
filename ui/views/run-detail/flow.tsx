import { EmptyPanel } from '../../components/empty-state';
import { useRun } from '../../hooks/use-run';
import { flowView } from '../../lib/flow';
import { decidedAt } from '../../lib/router-checks';
import { flowTab, rail, routed } from './flow.css';
import { FlowMap } from './flow-map';
import { FlowStop } from './flow-stop';
import { RouteEvent } from './route-event';
import { RouteStop } from './route-stop';
import { RouterLadder } from './router-ladder';

/** The Flow tab. */
export function RunFlow() {
  const run = useRun();
  const view = flowView(run);
  if (view === null) return <EmptyPanel title="No flow map" why="Factory has no steps to show for the flow of this run." testId="run-detail.flow.empty" />;
  // Only old runs are flow B. It has one step, so the map would hide what decided. The other refusals have a flow to show.
  if (view.flow === 'B' && view.route?.decision === 'refused') {
    const { route } = view;
    return (
      <div className={flowTab}>
        <FlowStop run={run} view={view} title={`Refused at router step ${decidedAt(route)} \u00b7 route_refused`} detail={`${route.reason} Rule ${route.rule}.`} />
        <div className={routed}>
          <RouterLadder run={run} route={route} />
          <div className={rail}>
            <RouteEvent route={route} exitCode={view.stop?.exit_code ?? null} />
            <RouteStop run={run} />
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className={flowTab}>
      <FlowStop run={run} view={view} />
      <FlowMap run={run} view={view} />
    </div>
  );
}
