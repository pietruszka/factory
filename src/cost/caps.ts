import type { Config } from '../config/schema.js';
import { FactoryError } from '../platform/errors.js';
import type { FlowCaps } from './types.js';

export { checkCaps, spentUsdOf } from './budget.js';

function capsOf(caps: Config['caps'], flow: string): Config['caps'][keyof Config['caps']] {
  // SAFETY: Object.hasOwn confirmed flow is an own key of caps, so it is a keyof Config['caps'].
  const found = Object.hasOwn(caps, flow) ? caps[flow as keyof Config['caps']] : undefined;
  if (found === undefined) {
    throw new FactoryError({
      code: 'unknown_flow',
      message: `Flow ${flow} has no caps in the config.`,
      where: `caps.${flow}`,
      next: `Use one of the flows with caps: ${Object.keys(caps).join(', ')}.`,
      exitCode: 2,
    });
  }
  return found;
}

/** The dollar and minute caps of a flow from the merged config. An unknown flow is `unknown_flow`. */
export function flowCaps(caps: Config['caps'], flow: string): FlowCaps {
  const { usd, minutes } = capsOf(caps, flow);
  return { usd, minutes };
}

/** `caps.<flow>.fix_loops` from the merged config: how many fixes of each kind a run gets. */
export function fixLoopLimit(caps: Config['caps'], flow: string): number {
  return capsOf(caps, flow).fix_loops;
}
