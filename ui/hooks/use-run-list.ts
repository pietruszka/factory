import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { RUN_STATUSES } from '../../src/event-log/schema';

const runStatus = z.enum(RUN_STATUSES);
const laneState = z.enum(['pending', 'running', 'done', 'failed']);

const listRunSchema = z.object({
  run_id: z.string().nullable(),
  repo: z.string().nullable(),
  tier: z.string().nullable(),
  ticket: z.string().nullable(),
  flow: z.string().nullable(),
  status: runStatus.nullable(),
  summary: z.string().nullable(),
  cost: z.string(),
  duration: z.string(),
  tokens: z.string(),
  step: z.string().nullable(),
  attempt: z.number().nullable(),
  next: z.string().nullable(),
  last_event_at: z.string().nullable(),
  started_at: z.string().nullable(),
  stale: z.boolean(),
  reason: z.string().nullable(),
  cap_usd_effective: z.number().nullable(),
  spent_usd: z.number().nullable(),
  pr: z.object({ number: z.number(), url: z.string().optional() }).nullable(),
  fix_loops: z.object({ count: z.number(), cap: z.number().nullable() }),
  lanes: z.object({
    router: laneState,
    planner: laneState,
    builder: laneState,
    gates: laneState,
    verifiers: laneState,
    reviewer: laneState,
  }),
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
  server: z.object({
    host: z.string(),
    port: z.number(),
    factory_version: z.string(),
    db_schema_version: z.number().nullable(),
    poll_interval_ms: z.number(),
  }),
});

export type ListBody = z.infer<typeof listBodySchema>;

export function useRunList() {
  return useQuery({
    queryKey: ['runs'],
    // shortcut: interval overlap relies on React Query 5.108.5 not passing cancelRefetch, upgrade the guard if that package changes
    refetchInterval: (query) => query.state.data?.server.poll_interval_ms ?? 1000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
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
