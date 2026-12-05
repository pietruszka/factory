import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { RUN_STATUSES } from '../../src/event-log/schema';

const runStatus = z.enum(RUN_STATUSES);

const listRunSchema = z.object({
  ticket: z.string().nullable(),
  flow: z.string().nullable(),
  status: runStatus.nullable(),
  summary: z.string().nullable(),
  cost: z.string(),
  duration: z.string(),
  tokens: z.string(),
  next: z.string().nullable(),
  last_event_at: z.string().nullable(),
});

const listBodySchema = z.object({
  runs: z.array(listRunSchema),
  active: z.object({
    count: z.number(),
    status: runStatus.nullish(),
    step: z.string().nullish(),
    ticket: z.string().nullish(),
  }),
  week: z.object({
    count: z.number(),
    cost: z.string(),
  }),
});

export type ListBody = z.infer<typeof listBodySchema>;

export function useRunList() {
  return useQuery({
    queryKey: ['runs'],
    queryFn: async (): Promise<ListBody> => {
      // Node fetch rejects a path-only URL. The browser would resolve it against the page.
      const response = await fetch(new URL('/api/list', window.location.href));
      if (!response.ok) throw new Error('list failed');
      const json: unknown = await response.json();
      const parsed = listBodySchema.safeParse(json);
      if (!parsed.success) throw new Error('list body');
      return parsed.data;
    },
  });
}
