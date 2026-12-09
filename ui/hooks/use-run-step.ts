import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { isPhase } from '../../src/event-log/schema';
import { useServer } from './use-server';

const stepSchema = z.object({
  schema_version: z.literal(1),
  step: z.object({
    prompt: z.string().nullable(),
    diff: z.string().nullable(),
    plan: z.array(z.object({
      ac: z.number(),
      text: z.string(),
      check: z.string(),
    })),
    review: z.array(z.string()),
    gaps: z.array(z.string()),
  }).nullable(),
});

export type StepResponse = z.infer<typeof stepSchema>;

export function useRunStep(runId: string | null, step: string | null, attempt: string | null, status: string | null) {
  const serverInfo = useServer();
  const interval = serverInfo.data?.server.poll_interval_ms ?? 1000;
  return useQuery({
    queryKey: ['run-step', runId, step, attempt],
    enabled: runId !== null && step !== null && attempt !== null,
    refetchInterval: isPhase(status) ? interval : false,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<StepResponse> => {
      const response = await fetch(new URL(
        `/api/runs/${runId ?? ''}/steps/${step ?? ''}/${attempt ?? ''}`,
        window.location.href,
      ));
      if (!response.ok) throw new Error('step failed');
      const json: unknown = await response.json();
      const parsed = stepSchema.safeParse(json);
      if (!parsed.success) throw new Error('step body');
      return parsed.data;
    },
  });
}
