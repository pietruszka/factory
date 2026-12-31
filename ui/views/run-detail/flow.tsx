import { useSearchParams } from 'react-router';

import { EmptyPanel } from '../../components/empty-state';
import { useRun } from '../../hooks/use-run';
import { flowView, shownPart } from '../../lib/flow';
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
  const [params] = useSearchParams();
  // `?part=1` opens an earlier part. Without it the page follows the run.
  const part = run.parts.find((one) => String(one.part) === params.get('part') && one.state !== 'pending') ?? shownPart(run);
  const view = flowView({ flow: run.flow, flow_state: part?.flow_state ?? run.flow_state });
  const now = flowView(run);
  if (view === null || now === null) return <EmptyPanel title="No flow map" why="Factory has no steps to show for the flow of this run." testId="run-detail.flow.empty" />;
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
      <FlowStop run={run} view={now} />
      <FlowMap run={run} view={view} part={part} />
    </div>
  );
}
