import { Panel } from '../../components/panel';
import { DASH } from '../../format';
import type { RouteDecision } from '../../lib/router-checks';
import { field, fields, fieldValue, panel, stageTitle } from './flow.css';

/** What the `route` event stored. The red values are the ones that refused the ticket. */
export function RouteEvent({ route, exitCode }: { route: RouteDecision; exitCode: number | null }) {
  const rows: [name: string, value: string, tone?: 'decided' | 'path'][] = [
    ['flow', route.flow, 'decided'],
    ['tier', route.tier],
    ['rule', route.rule, 'decided'],
    ['decision', route.decision, 'decided'],
    ['exit_code', exitCode === null ? DASH : `${exitCode} (route_refused)`, 'decided'],
    ['size / clarity', `${route.size} \u00b7 ${route.clarity}`],
    ['ui_involvement', route.ui_involvement],
    ['paths', route.paths.length === 0 ? DASH : route.paths.join(', '), 'path'],
  ];
  return (
    <Panel as="section" className={panel}>
      <h2 className={stageTitle}>Route event</h2>
      <dl className={fields}>
        {rows.map(([name, value, tone]) => (
          <div key={name} className={field}>
            <dt>{name}</dt>
            <dd className={fieldValue} data-tone={tone} data-testid={`run-detail.route-event.${name}`}>{value}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
