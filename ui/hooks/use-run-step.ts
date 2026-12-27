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
    plan_md: z.object({
      state: z.enum(['ok', 'missing', 'unreadable', 'pending']),
      text: z.string().nullable(),
      front_matter: z.string().nullable(),
      body: z.string().nullable(),
      lines: z.number().nullable(),
      bytes: z.number().nullable(),
    }).nullable().default(null),
    plan_outputs: z.object({
      gap: z.boolean(),
      ac_count: z.number(),
      test_count: z.number(),
      manual_count: z.number(),
      plan_hash: z.string().nullable(),
      per_test: z.enum(['on', 'off']),
      approval: z.enum(['approved', 'awaiting', 'changed']),
      approved_hash: z.string().nullable(),
      approver: z.string().nullable(),
      client: z.string().nullable(),
      approved_at: z.string().nullable(),
      ticket: z.string().nullable(),
    }).nullable().default(null),
    review_outputs: z.object({
      gap: z.enum(['missing', 'malformed']).nullable().default(null),
      outcome: z.enum(['approve', 'changes_requested']).nullable(),
      findings: z.array(z.object({
        severity: z.enum(['blocking', 'minor']).nullable(),
        text: z.string(),
        file: z.string().nullable(),
        line: z.number().nullable(),
      })).nullable(),
      criteria: z.array(z.object({
        ac: z.number(),
        status: z.enum(['met', 'unmet', 'missing']),
      })),
      fix_step: z.string().nullable(),
      fix_attempt: z.number().nullable(),
      filter_step: z.string().nullable().default(null),
    }).nullable().default(null),
    filter_outputs: z.object({
      gap: z.enum(['missing', 'malformed']).nullable(),
      findings: z.array(z.object({
        decision: z.enum(['keep', 'low_confidence', 'drop']),
        severity: z.enum(['blocking', 'minor']),
        file: z.string().nullable(),
        line: z.number().nullable(),
        text: z.string(),
        reason: z.string(),
      })),
    }).nullable().default(null),
    builder_outputs: z.object({
      changes: z.array(z.object({
        path: z.string().min(1),
        kind: z.enum(['added', 'modified', 'deleted']),
      })),
      run_total: z.object({
        files: z.number().int().nonnegative(),
        added: z.number().int().nonnegative(),
        removed: z.number().int().nonnegative(),
      }).nullable(),
    }).nullable().default(null),
    test_outputs: z.object({
      frozen: z.array(z.object({
        path: z.string(),
        sha256: z.string(),
      })).nullable(),
      files: z.array(z.object({
        path: z.string(),
        kind: z.enum(['added', 'modified', 'deleted']),
      })).nullable(),
    }).nullable().default(null),
    outputs: z.object({
      state: z.enum(['running', 'stopped', 'no_changes']).nullable(),
      run_status: z.string().nullable(),
      exit_reason: z.string().nullable(),
      next_command: z.string().nullable(),
      pending: z.array(z.string()),
    }).default({ state: null, run_status: null, exit_reason: null, next_command: null, pending: [] }),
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
