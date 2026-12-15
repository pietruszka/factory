import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { isPhase } from '../../src/event-log/schema';
import { useServer } from './use-server';

const checkSchema = z.object({
  item: z.string(),
  ok: z.boolean(),
  note: z.string().nullable(),
});

const acMapSchema = z.object({
  ac: z.number().int(),
  text: z.string(),
  check: z.string().nullable(),
  path: z.string().nullable(),
  manual: z.boolean(),
  result: z.enum(['pass', 'fail', 'manual', 'no row', 'not run yet', 'not verified per test']),
  note: z.string().nullable(),
});

const gateSchema = z.object({
  schema_version: z.literal(1),
  gates: z.array(z.object({
    id: z.number().nullable(),
    command: z.string().nullable(),
    exit_code: z.number().nullable(),
    timed_out: z.boolean().nullable(),
    log_path: z.string().nullable(),
    checks: z.array(checkSchema),
  })),
  verifiers: z.array(z.object({
    id: z.number().nullable(),
    verifier: z.string().nullable(),
    status: z.string().nullable(),
    checks: z.array(checkSchema),
  })),
  frozen_paths: z.array(z.string()),
  ac_map: z.array(acMapSchema),
  gaps: z.array(z.string()),
});

export type GateResponse = z.infer<typeof gateSchema>;

export function useGateEvidence(runId: string | null, status: string | null) {
  const serverInfo = useServer();
  const interval = serverInfo.data?.server.poll_interval_ms ?? 1000;
  return useQuery({
    queryKey: ['gate-evidence', runId],
    enabled: runId !== null,
    refetchInterval: isPhase(status) ? interval : false,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<GateResponse> => {
      const response = await fetch(new URL(`/api/runs/${runId ?? ''}/gates`, window.location.href));
      if (!response.ok) throw new Error('gates failed');
      const json: unknown = await response.json();
      const parsed = gateSchema.safeParse(json);
      if (!parsed.success) throw new Error('gates body');
      return parsed.data;
    },
  });
}
