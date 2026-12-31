import type { DetailRun } from '../hooks/use-run-detail';

export type RouteDecision = NonNullable<NonNullable<DetailRun['flow_state']>['route']>;

export interface RouterCheck {
  title: string;
  state: 'done' | 'stopped' | 'pending';
  badge: string;
  text: string;
}

/** The router step that refused an old flow B run. The router no longer gives flow B. The tier was checked before the flow. */
export function decidedAt(route: RouteDecision): number {
  return route.tier === 'T2' ? 6 : 7;
}

/** The ten steps of the router when flow B was still refused, for an old flow B run. */
export function routerChecks(route: RouteDecision): RouterCheck[] {
  const at = decidedAt(route);
  const paths = route.paths.length === 0 ? 'No path in the ticket.' : `Paths: ${route.paths.join(', ')}.`;
  const steps: [title: string, badge: string, text: string][] = [
    ['risk_tiers non-empty?', 'pass', 'The repo config has a list for T0, T1 and T2.'],
    ['Classify flow & tier', `${route.flow} \u00b7 ${route.tier}`, `Rule ${route.rule}. ${paths}`],
    ['Flow E deployed-only?', 'no', `Skipped: the flow is ${route.flow}, not E.`],
    ['Flow C first?', 'no', 'The ticket does not need refinement first.'],
    ['Empty acceptance criteria?', 'no', 'The ticket has acceptance criteria.'],
    ['Tier T2 (incl. H-3)?', 'no', `The tier is ${route.tier}.`],
    ['Flow B, D or G?', 'no', `The flow is ${route.flow}.`],
    ['Flow F (PR review)?', 'no', ''],
    ['Flow H at T1?', 'no', ''],
    ['Accept A/E (T0, T1) or H (T0)', 'no', ''],
  ];
  return steps.map(([title, badge, text], index) => {
    const step = index + 1;
    if (step < at) return { title, state: 'done', badge, text };
    if (step > at) return { title, state: 'pending', badge: 'skipped', text: `Not reached: decided at step ${at}.` };
    return { title, state: 'stopped', badge: 'REFUSED', text: `${text} Next: ${route.next}` };
  });
}
