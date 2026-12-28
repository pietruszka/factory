import { useOutletContext } from 'react-router';

import type { DetailRun } from './use-run-detail';

/** What `RunDetail` hands to its tabs. */
export interface RunOutlet {
  run: DetailRun;
}

/** The loaded run, inside a tab of `/runs/:runId`. */
export function useRun(): DetailRun {
  return useOutletContext<RunOutlet>().run;
}
