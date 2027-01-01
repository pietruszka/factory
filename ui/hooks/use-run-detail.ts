import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { RUN_STATUSES, isPhase } from '../../src/event-log/schema';
import { POLL_OPTIONS, request, runUrl } from './request';
import { usePollInterval } from './use-poll-interval';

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

const flowStateSchema = z.object({
  phase: z.string(),
  current: z.string().nullable(),
  steps: z.array(z.object({
    id: z.string(),
    state: z.enum(['done', 'failed', 'running', 'waiting', 'stopped', 'skipped', 'pending']),
    step: z.string().nullable(),
    attempt: z.number().nullable(),
    used: z.number().nullable(),
    cap: z.number().nullable(),
  })),
  stop: z.object({
    status: z.enum(RUN_STATUSES),
    reason: z.string().nullable(),
    next: z.string().nullable(),
    exit_code: z.number().nullable(),
  }).nullable(),
  route: z.object({
    flow: z.string(),
    tier: z.string(),
    size: z.string(),
    clarity: z.string(),
    ui_involvement: z.string(),
    rule: z.string(),
    decision: z.enum(['accept', 'refused', 'needs_human']),
    reason: z.string(),
    next: z.string(),
    paths: z.array(z.string()),
  }).nullable(),
}).nullable().default(null);

/** `merged_at` is absent until `factory clean` saw the merge, so absent does not mean that it is open. */
const prSchema = z.object({ number: z.number(), url: z.string().optional(), merged_at: z.string().optional() });

const runSchema = z.object({
  run_id: z.string(),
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
  /** The status is still a phase, but no process of the run is alive. */
  stale: z.boolean().default(false),
  duration: z.string(),
  approval_wait: z.string().nullable(),
  approval_from: z.string().nullable(),
  approved_line: z.string().nullable(),
  approval_ended_at: z.string().nullable(),
  pr: prSchema.nullable(),
  fix_loops: z.object({ count: z.number(), cap: z.number().nullable() }),
  totals: usageSchema,
  /** Empty for a plan with one part. */
  parts: z.array(z.object({
    part: z.number(),
    total: z.number(),
    title: z.string(),
    state: z.enum(['done', 'running', 'failed', 'stopped', 'pending']),
    fix_loops: z.object({ count: z.number(), cap: z.number().nullable() }),
    duration: z.string().nullable(),
    usage: usageSchema,
    pr: prSchema.nullable(),
    /** Set only for a part that a later one followed. The map of the latest part is `flow_state` of the run. */
    flow_state: flowStateSchema,
  })).default([]),
  steps: z.array(z.object({
    step: z.string(),
    attempt: z.number(),
    role: z.string().nullable(),
    model: z.string().nullable(),
    purpose: z.string().nullable(),
    exit_reason: z.string().nullable(),
    status: z.string(),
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
  run_folder: z.object({ path: z.string(), files: z.array(z.string()) }).nullable().default(null),
  app_run: z.object({
    command: z.string(),
    port: z.number().nullable(),
    cwd: z.string().nullable(),
    url: z.string().nullable(),
  }).nullable(),
  review: z.object({
    text: z.string().nullable(),
    draft: z.object({
      url: z.string(),
      ticket: z.string(),
      headSha: z.string(),
      outcome: z.enum(['approve', 'changes_requested']),
      problems: z.array(z.string()),
      criteria: z.array(z.object({ ac: z.number(), text: z.string(), met: z.boolean(), evidence: z.string(), evidenceFound: z.boolean() })),
      gates: z.array(z.object({ gate: z.string(), ok: z.boolean(), note: z.string() })),
      findings: z.array(z.object({
        severity: z.enum(['blocking', 'minor']),
        file: z.string().optional(),
        line: z.number().optional(),
        text: z.string(),
        decision: z.enum(['keep', 'low_confidence', 'drop']),
      })),
    }).nullable().default(null),
    verdict: z.enum(['approve', 'changes_requested']).nullable(),
    ticket: z.string().nullable(),
    pr_number: z.number().nullable(),
    pr_url: z.string().nullable(),
    dropped: z.number().nullable(),
    filtered: z.boolean(),
  }).nullable().default(null),
  flow_state: flowStateSchema,
  /** Null while the run works normally, and when nothing is left to do. */
  next_action: z.object({
    kind: z.enum(['stopped', 'approval', 'approved', 'mockup', 'gone', 'passed']),
    phase: z.string(),
    reason: z.string().nullable(),
    gate: z.object({ command: z.string(), log_path: z.string() }).nullable(),
    note: z.string().nullable(),
    commands: z.array(z.string()),
    exit_code: z.number().nullable(),
  }).nullable().default(null),
});

const runDetailSchema = z.object({
  schema_version: z.literal(1),
  run: runSchema.nullable(),
});

export type DetailRun = NonNullable<z.infer<typeof runDetailSchema>['run']>;
export type DetailStep = DetailRun['steps'][number];

export function useRunDetail(runId: string | null) {
  const interval = usePollInterval();
  return useQuery({
    queryKey: ['run', runId],
    enabled: runId !== null,
    refetchInterval: (query) => isPhase(query.state.data?.run?.status ?? null) ? interval : false,
    ...POLL_OPTIONS,
    queryFn: () => request('run', runUrl(runId), runDetailSchema),
  });
}
