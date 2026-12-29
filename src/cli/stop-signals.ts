import { constants } from 'node:os';

import { killLiveGroups } from '../ports/live-groups.js';

/** Workers and gates lead their own process groups, so Ctrl-C does not reach them. This kills them, then exits as a shell expects. */
export function killChildrenOnSignal(): void {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.once(signal, () => {
      killLiveGroups();
      process.exit(128 + constants.signals[signal]);
    });
  }
}
