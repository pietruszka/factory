import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { isPhase, type RunStatus } from '../../src/event-log/schema';
import { useServer } from './use-server';

const refinementSchema = z.object({
  schema_version: z.literal(1),
  refinement: z.object({
    questions: z.array(z.object({ number: z.number(), question: z.string(), recommended: z.string() })),
    decisions: z.array(z.object({
      kind: z.enum(['cited', 'you_decide']),
      question: z.string(),
      outcome: z.string(),
      citations: z.array(z.string()),
    })).nullable(),
    criteria: z.array(z.object({ number: z.number(), check: z.string(), text: z.string(), how: z.string() })).nullable(),
    mockup: z.object({
      version_name: z.string(),
      version_id: z.string(),
      file: z.string(),
      pngs: z.array(z.object({ file: z.string(), url: z.string() })),
      pdfs: z.array(z.string()),
    }).nullable(),
    approval: z.object({ approver: z.string(), client: z.string(), at: z.string().nullable() }).nullable(),
  }).nullable(),
});

export type RefinementBody = NonNullable<z.infer<typeof refinementSchema>['refinement']>;

/** Keyed by the run status, so a new pause or an approval is read again. Polls while the run works. */
export function useRefinement(runId: string, status: RunStatus | null) {
  const serverInfo = useServer();
  const interval = serverInfo.data?.server.poll_interval_ms ?? 1000;
  return useQuery({
    queryKey: ['refinement', runId, status],
    refetchInterval: isPhase(status) ? interval : false,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const response = await fetch(new URL(`/api/runs/${encodeURIComponent(runId)}/refinement`, window.location.href));
      if (!response.ok) throw new Error('refinement failed');
      const json: unknown = await response.json();
      const parsed = refinementSchema.safeParse(json);
      if (!parsed.success) throw new Error('refinement body');
      return parsed.data;
    },
  });
}
