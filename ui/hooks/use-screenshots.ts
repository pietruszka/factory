import { useQueries, useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { parseStepName } from '../../src/event-log/step-id';
import { POLL_OPTIONS, request, runUrl } from './request';
import { usePollInterval } from './use-poll-interval';

const shotSchema = z.object({
  file: z.string(),
  sequence: z.number(),
  at: z.string(),
  bytes: z.number(),
  width: z.number(),
  height: z.number(),
  url: z.string(),
});

const screenshotsSchema = z.object({
  schema_version: z.literal(1),
  screenshots: z.object({
    stem: z.string(),
    state: z.enum(['ok', 'running', 'empty']),
    dir: z.string(),
    shots: z.array(shotSchema),
  }).nullable(),
});

export type ScreenshotsResponse = z.infer<typeof screenshotsSchema>;
export type ScreenshotShot = z.infer<typeof shotSchema>;
export type ScreenshotsBody = NonNullable<ScreenshotsResponse['screenshots']>;

function loadScreenshots(runId: string | null, step: string | null, attempt: string | null): Promise<ScreenshotsResponse> {
  return request('screenshots', runUrl(runId, 'steps', step, attempt, 'screenshots'), screenshotsSchema);
}

/** The open attempt. Enabled only for step id `build`. Polls while that step is `running`. */
export function useScreenshots(
  runId: string | null,
  step: string | null,
  attempt: string | null,
  stepStatus: string | null,
  endedAt: string | null,
) {
  const interval = usePollInterval();
  const ready = runId !== null && parseStepName(step ?? '')?.kind === 'build' && attempt !== null;
  return useQuery({
    queryKey: ['screenshots', runId, step, attempt, endedAt],
    enabled: ready,
    refetchInterval: ready && stepStatus === 'running' ? interval : false,
    ...POLL_OPTIONS,
    queryFn: () => loadScreenshots(runId, step, attempt),
  });
}

export interface SiblingCount {
  attempt: number;
  count: number | null;
}

/** Counts for the other attempts of this build step. The open attempt is left to `useScreenshots`. */
export function useScreenshotCounts(
  runId: string | null,
  step: string | null,
  attempts: readonly { attempt: number; status: string }[],
  current: string | null,
  enabled: boolean,
): SiblingCount[] {
  const interval = usePollInterval();
  const queries = useQueries({
    queries: attempts.map((row) => {
      const attempt = String(row.attempt);
      const open = attempt === current;
      const live = enabled && !open && row.status === 'running';
      return {
        queryKey: ['screenshots', runId, step, attempt, 'count'],
        enabled: enabled && runId !== null && parseStepName(step ?? '')?.kind === 'build' && !open,
        refetchInterval: live ? interval : false,
        ...POLL_OPTIONS,
        queryFn: () => loadScreenshots(runId, step, attempt),
      };
    }),
  });
  return attempts.map((row, index) => {
    const loaded = queries[index]?.data;
    const body = loaded?.screenshots ?? null;
    const count = loaded === undefined ? null : (body?.shots.length ?? 0);
    return { attempt: row.attempt, count };
  });
}
