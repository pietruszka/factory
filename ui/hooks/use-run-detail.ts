import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { RUN_STATUSES, isPhase } from '../../src/event-log/schema';
import { useServer } from './use-server';

const usageSchema = z.object({
  cost: z.string(),
  detail: z.string().nullable(),
  reported_usd: z.number(),
  estimated_usd: z.number(),
  input_tokens: z.number().nullable(),
  output_tokens: z.number().nullable(),
  cache_read_tokens: z.number().nullable(),
  cache_write_tokens: z.number().nullable(),
  reasoning_tokens: z.number().nullable(),
  context_used: z.number().nullable(),
  context_window: z.number().nullable(),
});

const runSchema = z.object({
  run_id: z.string().nullable(),
  ticket: z.string().nullable(),
  repo: z.string().nullable(),
  flow: z.string().nullable(),
  status: z.enum(RUN_STATUSES).nullable(),
  tier: z.string().nullable(),
  base_commit: z.string().nullable(),
  config_hash: z.string().nullable(),
  summary: z.string().nullable(),
  started_at: z.string().nullable(),
  ended_at: z.string().nullable(),
  duration: z.string(),
  approval_wait: z.string().nullable(),
  approval_from: z.string().nullable(),
  approved_line: z.string().nullable(),
  approval_ended_at: z.string().nullable(),
  pr: z.object({ number: z.number(), url: z.string().optional() }).nullable(),
  fix_loops: z.object({ count: z.number(), cap: z.number().nullable() }),
  totals: usageSchema,
  steps: z.array(z.object({
    step: z.string().nullable(),
    attempt: z.number().nullable(),
    role: z.string().nullable(),
    model: z.string().nullable(),
    purpose: z.string().nullable(),
    exit_reason: z.string().nullable(),
    status: z.string().nullable(),
    started_at: z.string().nullable(),
    ended_at: z.string().nullable(),
    usage: usageSchema,
  })),
  marks: z.array(z.object({
    id: z.number().nullable(),
    type: z.string(),
    started_at: z.string().nullable(),
    ended_at: z.string().nullable(),
    status: z.string().nullable(),
    command: z.string().nullable(),
    flow: z.string().nullable(),
    tier: z.string().nullable(),
    verifier: z.string().nullable(),
    outcome: z.string().nullable(),
    number: z.number().nullable(),
  })),
  approvals: z.array(z.object({
    plan_hash: z.string().nullable(),
    approver: z.string().nullable(),
    client: z.string().nullable(),
    approved_at: z.string().nullable(),
  })),
  gaps: z.array(z.string()),
  processes: z.array(z.object({
    pid: z.number().nullable(),
    command: z.string().nullable(),
    step: z.string().nullable(),
    started_at: z.string().nullable(),
    ended_at: z.string().nullable(),
  })).default([]),
  worktree: z.object({
    path: z.string(),
    mode: z.enum(['linked', 'standalone']),
    removed: z.boolean(),
    exists: z.boolean(),
  }).nullable(),
  app_run: z.object({
    command: z.string(),
    url: z.string().nullable(),
  }).nullable(),
});

const runDetailSchema = z.object({
  schema_version: z.literal(1),
  run: runSchema.nullable(),
});

export type RunDetailResponse = z.infer<typeof runDetailSchema>;
export type DetailRun = NonNullable<RunDetailResponse['run']>;

export function useRunDetail(runId: string | null) {
  const serverInfo = useServer();
  const interval = serverInfo.data?.server.poll_interval_ms ?? 1000;
  return useQuery({
    queryKey: ['run', runId],
    enabled: runId !== null,
    refetchInterval: (query) => isPhase(query.state.data?.run?.status ?? null) ? interval : false,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<RunDetailResponse> => {
      const response = await fetch(new URL(`/api/runs/${runId ?? ''}`, window.location.href));
      if (!response.ok) throw new Error('run failed');
      const json: unknown = await response.json();
      const parsed = runDetailSchema.safeParse(json);
      if (!parsed.success) throw new Error('run body');
      return parsed.data;
    },
  });
}
