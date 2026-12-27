import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { isPhase } from '../../src/event-log/schema';
import { POLL_OPTIONS, request, runUrl } from './request';
import { usePollInterval } from './use-poll-interval';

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
  const interval = usePollInterval();
  return useQuery({
    queryKey: ['run-events', runId],
    enabled: runId !== null,
    refetchInterval: isPhase(status) ? interval : false,
    ...POLL_OPTIONS,
    queryFn: async (): Promise<RunEventsResponse> => {
      const previous = queryClient.getQueryData<RunEventsResponse>(['run-events', runId]);
      const since = newestId(previous?.events);
      const url = runUrl(runId, 'events');
      if (since > 0) url.searchParams.set('since', String(since));
      const body = await request('events', url, eventsSchema);
      if (previous === undefined || since === 0) return body;
      return { schema_version: 1, events: [...previous.events, ...body.events] };
    },
  });
}
