import { Link } from 'react-router';

import { outputsLink, refineHead } from './step-detail.css';

/** The first row of a flow C Outputs card: what was stored, and the way to the Refinement tab. */
export function RefineHead({ runId, screen, children }: { runId: string; screen: 'grill' | 'mockup'; children: string }) {
  return (
    <div className={refineHead}>
      <span data-testid={`step-detail.${screen}.summary`}>{children}</span>
      <Link className={outputsLink} to={`/runs/${runId}/refinement`} data-testid={`step-detail.${screen}.refinement`}>{'Refinement tab \u2192'}</Link>
    </div>
  );
}
