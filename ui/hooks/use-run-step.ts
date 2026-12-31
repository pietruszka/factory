import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { isPhase } from '../../src/event-log/schema';
import { POLL_OPTIONS, request, runUrl } from './request';
import { usePollInterval } from './use-poll-interval';

/** Null when the review recorded no findings. */
const findingsSchema = z.array(z.object({
  severity: z.enum(['blocking', 'minor']).nullable(),
  text: z.string(),
  file: z.string().nullable(),
  line: z.number().nullable(),
})).nullable();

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
    review: findingsSchema,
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
      findings: findingsSchema,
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
    grill_outputs: z.object({
      gap: z.enum(['missing', 'replaced']).nullable(),
      replaced_by: z.object({ step: z.string(), attempt: z.number() }).nullable(),
      sent_back: z.boolean(),
      attempts: z.array(z.object({
        attempt: z.number(),
        status: z.string(),
        exit_reason: z.string().nullable(),
        problems: z.string().nullable(),
      })),
      answers: z.array(z.object({ question: z.string(), answer: z.string(), citations: z.array(z.string()) })),
      defaults: z.array(z.object({ question: z.string(), choice: z.string(), undo: z.string(), citations: z.array(z.string()) })),
      questions: z.array(z.object({ number: z.number(), kind: z.string(), question: z.string(), recommended: z.string() })),
      criteria: z.array(z.object({ number: z.number(), check: z.string(), text: z.string(), how: z.string() })),
    }).nullable().default(null),
    mockup_outputs: z.object({
      gap: z.enum(['sent_back', 'not_exported', 'malformed']).nullable(),
      sent_back_to: z.string().nullable(),
      version_name: z.string().nullable(),
      pngs: z.array(z.object({
        file: z.string(),
        url: z.string().nullable(),
        bytes: z.number().nullable(),
        width: z.number().nullable(),
        height: z.number().nullable(),
      })),
      answering: z.object({
        note: z.string().nullable(),
        comments: z.number().nullable(),
        overlaps: z.array(z.string()).nullable(),
      }).nullable(),
      drawings: z.array(z.object({ step: z.string(), overlaps: z.number().nullable(), sent_back_to: z.string().nullable() })),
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
export type StepFiles = NonNullable<StepResponse['step']>;

export function useRunStep(runId: string | null, step: string | null, attempt: string | null, status: string | null) {
  const interval = usePollInterval();
  return useQuery({
    queryKey: ['run-step', runId, step, attempt],
    enabled: runId !== null && step !== null && attempt !== null,
    refetchInterval: isPhase(status) ? interval : false,
    ...POLL_OPTIONS,
    queryFn: () => request('step', runUrl(runId, 'steps', step, attempt), stepSchema),
  });
}
