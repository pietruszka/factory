import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

const eventSchema = z.object({
  id: z.number().nullable(),
  type: z.string().nullable(),
  step: z.string().nullable(),
  role: z.string().nullable(),
  started_at: z.string().nullable(),
  status: z.string().nullable(),
  input_tokens: z.number().nullable(),
  output_tokens: z.number().nullable(),
  cost: z.string(),
  payload: z.unknown(),
});

const eventsSchema = z.object({
  schema_version: z.literal(1),
  events: z.array(eventSchema),
});

type RunEventsResponse = z.infer<typeof eventsSchema>;

export function useRunEvents(runId: string | null) {
  return useQuery({
    queryKey: ['run-events', runId],
    enabled: runId !== null,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<RunEventsResponse> => {
      const response = await fetch(new URL(`/api/runs/${runId ?? ''}/events`, window.location.href));
      if (!response.ok) throw new Error('events failed');
      const json: unknown = await response.json();
      const parsed = eventsSchema.safeParse(json);
      if (!parsed.success) throw new Error('events body');
      return parsed.data;
    },
  });
}
