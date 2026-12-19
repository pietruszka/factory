import { useQueries, useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { useServer } from './use-server';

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
    state: z.enum(['ok', 'running', 'empty', 'expired']),
    dir: z.string(),
    removed_at: z.string().nullable(),
    removed_files: z.number(),
    shots: z.array(shotSchema),
  }).nullable(),
});

export type ScreenshotsResponse = z.infer<typeof screenshotsSchema>;
export type ScreenshotShot = z.infer<typeof shotSchema>;
export type ScreenshotsBody = NonNullable<ScreenshotsResponse['screenshots']>;

async function loadScreenshots(runId: string, step: string, attempt: string): Promise<ScreenshotsResponse> {
  const response = await fetch(new URL(
    `/api/runs/${encodeURIComponent(runId)}/steps/${encodeURIComponent(step)}/${encodeURIComponent(attempt)}/screenshots`,
    window.location.href,
  ));
  if (!response.ok) throw new Error('screenshots failed');
  const json: unknown = await response.json();
  const parsed = screenshotsSchema.safeParse(json);
  if (!parsed.success) throw new Error('screenshots body');
  return parsed.data;
}

/** The open attempt. Enabled only for step id `build`. Polls while that step is `running`. */
export function useScreenshots(
  runId: string | null,
  step: string | null,
  attempt: string | null,
  stepStatus: string | null,
  endedAt: string | null,
) {
  const serverInfo = useServer();
  const interval = serverInfo.data?.server.poll_interval_ms ?? 1000;
  const ready = runId !== null && step === 'build' && attempt !== null;
  return useQuery({
    queryKey: ['screenshots', runId, step, attempt, endedAt],
    enabled: ready,
    refetchInterval: ready && stepStatus === 'running' ? interval : false,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
    queryFn: () => loadScreenshots(runId ?? '', step ?? '', attempt ?? ''),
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
  attempts: readonly { attempt: number | null; status: string | null }[],
  current: string | null,
  enabled: boolean,
): SiblingCount[] {
  const serverInfo = useServer();
  const interval = serverInfo.data?.server.poll_interval_ms ?? 1000;
  const rows = attempts.filter((row) => row.attempt !== null);
  const queries = useQueries({
    queries: rows.map((row) => {
      const attempt = String(row.attempt);
      const open = attempt === current;
      const live = enabled && !open && row.status === 'running';
      return {
        queryKey: ['screenshots', runId, step, attempt, 'count'],
        enabled: enabled && runId !== null && step === 'build' && !open,
        refetchInterval: live ? interval : false,
        refetchIntervalInBackground: true,
        refetchOnWindowFocus: false,
        queryFn: () => loadScreenshots(runId ?? '', step ?? '', attempt),
      };
    }),
  });
  return rows.map((row, index) => {
    const loaded = queries[index]?.data;
    const body = loaded?.screenshots ?? null;
    const count = loaded === undefined ? null : (body?.shots.length ?? 0);
    return { attempt: row.attempt ?? 0, count };
  });
}
