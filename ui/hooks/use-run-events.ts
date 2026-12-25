import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { isPhase } from '../../src/event-log/schema';
import { useServer } from './use-server';

const eventSchema = z.object({
  id: z.number().nullable(),
  type: z.string().nullable(),
  step: z.string().nullable(),
  role: z.string().nullable(),
  started_at: z.string().nullable(),
  // shortcut: MSW fixtures omit ended_at; default a missing key to null, drop the default when those fixtures store the field
  ended_at: z.string().nullable().default(null),
  status: z.string().nullable(),
  input_tokens: z.number().nullable(),
  output_tokens: z.number().nullable(),
  cost: z.string(),
  payload: z.unknown(),
  payload_raw: z.string().optional(),
});

const eventsSchema = z.object({
  schema_version: z.literal(1),
  events: z.array(eventSchema),
});

type RunEventsResponse = z.infer<typeof eventsSchema>;

function newestId(events: RunEventsResponse['events'] | undefined): number {
  let max = 0;
  for (const event of events ?? []) {
    if (event.id !== null && event.id > max) max = event.id;
  }
  return max;
}

export function useRunEvents(runId: string | null, status: string | null) {
  const queryClient = useQueryClient();
  const serverInfo = useServer();
  const interval = serverInfo.data?.server.poll_interval_ms ?? 1000;
  return useQuery({
    queryKey: ['run-events', runId],
    enabled: runId !== null,
    refetchInterval: isPhase(status) ? interval : false,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<RunEventsResponse> => {
      const previous = queryClient.getQueryData<RunEventsResponse>(['run-events', runId]);
      const since = newestId(previous?.events);
      const url = new URL(`/api/runs/${runId ?? ''}/events`, window.location.href);
      if (since > 0) url.searchParams.set('since', String(since));
      const response = await fetch(url);
      if (!response.ok) throw new Error('events failed');
      const json: unknown = await response.json();
      const parsed = eventsSchema.safeParse(json);
      if (!parsed.success) throw new Error('events body');
      if (previous === undefined || since === 0) return parsed.data;
      return { schema_version: 1, events: [...previous.events, ...parsed.data.events] };
    },
  });
}
