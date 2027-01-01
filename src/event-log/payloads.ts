import { z } from 'zod';

import { WORKTREE_MODES } from '../config/schema.js';
import { FactoryError } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { FLOW_IDS, TIER_IDS } from '../router/route.js';
import { RUN_STATUSES } from './schema.js';

const text = z.string().min(1);

/** What the explorer may say about one acceptance criterion. */
export const EXPLORER_VERDICTS = ['seen', 'not seen', 'broken', 'not checkable'] as const;

const treeResult = z.enum(['killed', 'pid_reused', 'gone']);
const processEntry = z.strictObject({
  pid: z.number().int().min(1),
  term: treeResult,
  kill: treeResult.nullable(),
});

/** Payload schemas for event types the product writes. Other types still take any JSON. */
export const EVENT_PAYLOAD_SCHEMAS = {
  worktree_created: z.strictObject({
    path: text,
    base_commit: text,
    mode: z.enum(WORKTREE_MODES),
    allowed_paths: z.array(z.string()).optional(),
  }),
  /** The files a run may change from here on, saved as its build starts or resumes. The latest one counts. */
  paths_claimed: z.strictObject({ allowed_paths: z.array(z.string()) }),
  worktree_removed: z.strictObject({
    path: text,
    mode: z.enum(WORKTREE_MODES),
  }),
  worktree_install: z.strictObject({
    path: text,
    exit_code: z.number().int().nullable(),
  }),
  run_status: z.strictObject({
    from: z.enum(RUN_STATUSES),
    to: z.enum(RUN_STATUSES),
  }),
  loop: z.strictObject({
    kind: z.enum(['fix', 'verify_fail', 'revision', 'review']),
    /** The part it belongs to. Absent for a plan with one part. */
    part: z.number().int().min(1).optional(),
  }),
  /** Only for a plan with several parts. The latest one names the part the run works on; its diff starts at `base_commit`. */
  part_started: z.strictObject({
    part: z.number().int().min(1),
    total: z.number().int().min(2),
    title: text,
    base_commit: text,
  }),
  /** One per part, once its commit is in the worktree. */
  part_committed: z.strictObject({ part: z.number().int().min(1), title: text, commit: text }),
  run_stop: z.strictObject({
    next: text,
    fields: z.array(z.string()).optional(),
    spentUsd: z.number().finite().optional(),
    elapsedMs: z.number().finite().optional(),
  }),
  /** Written before the dev server of a login wait starts. `tree` is the git tree of the worktree then. */
  login_wait: z.strictObject({ tree: text }),
  mockup_exported: z.strictObject({
    version_id: text,
    version_name: text,
    file: text,
    pngs: z.array(text),
  }),
  /** Flow C: what waits for a person. Written before the run enters `awaiting_mockup_approval`; the latest one counts. */
  mockup_pause: z.strictObject({
    approver: text,
    questions: z.array(z.strictObject({ kind: text, question: text, recommended: text })),
    /** Null for a ticket without UI. */
    mockup: z
      .strictObject({
        version_id: text,
        version_name: text,
        file: text,
        frame_ids: z.array(z.number().int()),
        pngs: z.array(text),
      })
      .nullable(),
  }),
  /** Flow C: the approval. The event's `started_at` is the time, and `version_id` is null for a ticket without UI. */
  mockup_approved: z.strictObject({ version_id: text.nullable(), approver: text, client: text }),
  draft_pr: z.strictObject({
    number: z.number().int().min(1),
    url: text.optional(),
    /** The plan part it holds. Absent for a plan with one part. */
    part: z.number().int().min(1).optional(),
  }),
  /** Written once per pull request by `factory clean`, when the code host gives its merge time. */
  pr_merged: z.strictObject({ number: z.number().int().min(1), merged_at: text }),
  /** Only for a plan with several parts, once every part has its draft. `number` is null when the code host has no stacks for the repository. */
  pr_stack: z.strictObject({ number: z.number().int().min(1).nullable() }),
  ticket_check: z.strictObject({
    ok: z.boolean(),
    changed: z.array(z.string()),
  }),
  resumed: z.strictObject({
    from: z.enum(RUN_STATUSES),
    step: z.string().nullable(),
    base_commit: text,
    cap_usd_effective: z.number().finite().nullable(),
    processes: z.array(processEntry),
    minutes_added: z.number().int().min(1).nullable().optional(),
  }),
  killed: z.strictObject({
    processes: z.array(processEntry),
  }),
  abandoned: z.strictObject({
    processes: z.array(processEntry),
  }),
  preflight: z.strictObject({
    ok: z.boolean(),
    checks: z.array(z.string()),
    failed: z.strictObject({ code: text, where: text }).optional(),
    warnings: z.array(z.string()).optional(),
  }),
  write_scope: z.strictObject({
    changes: z.array(
      z.strictObject({
        path: text,
        kind: z.enum(['added', 'modified', 'deleted']),
      }),
    ),
    restored: z.array(z.string()),
    /** On a breach: the git tree of the worktree before the restore. It still holds the edits that were put back. */
    rejected_tree: text.optional(),
  }),
  route: z.strictObject({
    flow: z.enum(FLOW_IDS),
    tier: z.enum(TIER_IDS),
    size: z.literal('S'),
    clarity: z.enum(['clear', 'vague']),
    ui_involvement: z.enum(['none', 'ui']),
    contract_need: z.enum(['none', 'contract']),
    rule: text,
    decision: z.enum(['accept', 'refused', 'needs_human']),
    reason: text,
    next: text,
    paths: z.array(z.string()),
  }),
  plan_contract: z.strictObject({
    valid: z.boolean(),
    approvable: z.boolean(),
    error: text.optional(),
    questions: z.array(text),
    /** Flow E only. */
    repro: z.strictObject({ test: text, approach: text, expected_failure: text }).optional(),
  }),
  repro: z.strictObject({
    attempt: z.number().int().min(1),
    ok: z.boolean(),
    /** Of the last command run: the typecheck gate when that failed, else the one test. */
    exit_code: z.number().int().nullable(),
    test: text,
    result: text,
    path: text,
  }),
  /** Flow E: why the bug happened, from the builder's reply. */
  root_cause: z.strictObject({ text }),
  frozen_tests: z.strictObject({
    files: z.array(
      z.strictObject({
        path: text,
        sha256: text,
        /** The reproduction test of a flow E run, frozen when it was seen failing. */
        kind: z.literal('repro').optional(),
      }),
    ),
  }),
  gate: z.strictObject({
    command: text,
    exit_code: z.number().int().nullable(),
    timed_out: z.boolean(),
    log_path: text,
  }),
  verifier: z.strictObject({
    verifier: z.enum(['plan_conformance', 'ac_check', 'repro', 'lockfile', 'mockup']),
    status: z.enum(['pass', 'fail', 'inspected_nothing']),
    /** Verifier `mockup` only: the screenshot, relative to `runs/<runId>/`, and whether a vision model judged it. */
    screenshot: z.string().min(1).optional(),
    vision: z.enum(['run', 'not run']).optional(),
  }),
  review: z.strictObject({
    verdict: z.enum(['approve', 'changes_requested']),
    outcome: z.enum(['approve', 'changes_requested']),
    problems: z.array(z.string().min(1)),
    findings: z.array(z.strictObject({
      severity: z.enum(['blocking', 'minor']),
      file: z.string().min(1).optional(),
      line: z.number().int().min(1).optional(),
      text: z.string().min(1),
    })).optional(),
  }),
  /** What the explorer saw in the running app, or why it did not run. */
  explorer: z.strictObject({
    verdicts: z.array(z.strictObject({ ac: z.number().int().min(1), verdict: z.enum(EXPLORER_VERDICTS), note: z.string() })),
    skipped: text.optional(),
    /** `steps.json`, then each trace and video, relative to `runs/<runId>/`. */
    evidence: z.array(text).optional(),
  }),
  /** Flow F: every reviewer finding with the second model's (or code's) decision. */
  review_filter: z.strictObject({
    findings: z.array(z.strictObject({
      severity: z.enum(['blocking', 'minor']),
      file: z.string().min(1).optional(),
      line: z.number().int().min(1).optional(),
      text: z.string().min(1),
      decision: z.enum(['keep', 'low_confidence', 'drop']),
      reason: z.string().min(1),
    })),
  }),
  /** Flow F: something went wrong that does not stop the run, such as the clipboard copy. */
  review_warning: z.strictObject({ message: text }),
  usage: z.undefined(),
  step_refusal: z.strictObject({
    tool: z.string().min(1).nullable(),
    path: z.string().min(1).nullable(),
    reason: text,
  }),
} as const;

export type KnownEventType = keyof typeof EVENT_PAYLOAD_SCHEMAS;
export type EventPayload<T extends KnownEventType> = z.infer<(typeof EVENT_PAYLOAD_SCHEMAS)[T]>;

export function isKnownEventType(type: string): type is KnownEventType {
  return Object.hasOwn(EVENT_PAYLOAD_SCHEMAS, type);
}

function payloadInvalid(type: string, detail: string): FactoryError {
  return new FactoryError({
    code: 'event_payload_invalid',
    message: `Cannot read event type ${type}: payload ${detail}.`,
    where: `events.${type}.payload`,
    next: `Fix the ${type} event payload in the event log, or write a new one that matches its schema.`,
    exitCode: 2,
  });
}

/**
 * Parses `row.payload_json` with the schema for `type`. A present value that is not JSON or does not
 * match throws `event_payload_invalid`. Callers that treat a missing payload as “no value” check for
 * a string first and skip this call.
 */
export function readPayload<T extends KnownEventType>(
  row: { payload_json?: unknown },
  type: T,
): EventPayload<T> {
  const raw = row.payload_json;
  const text = jsonText.safeParse(raw);
  let parsed: unknown;
  if (raw === null || raw === undefined) {
    parsed = undefined;
  } else if (text.success) {
    try {
      parsed = JSON.parse(text.data);
    } catch {
      throw payloadInvalid(type, 'is not valid JSON');
    }
  } else {
    throw payloadInvalid(type, 'is not valid JSON');
  }

  const result = EVENT_PAYLOAD_SCHEMAS[type].safeParse(parsed);
  if (!result.success) {
    throw payloadInvalid(type, 'does not match its schema');
  }
  // SAFETY: safeParse succeeded against EVENT_PAYLOAD_SCHEMAS[type], whose parsed shape is EventPayload<T> for that type.
  return result.data as EventPayload<T>;
}

/** `readPayload` for a row that may be absent or carry no payload: both read as undefined. A damaged payload still throws. */
export function readPresentPayload<T extends KnownEventType>(
  row: { payload_json?: unknown } | undefined,
  type: T,
): EventPayload<T> | undefined {
  return row === undefined || !jsonText.safeParse(row.payload_json).success ? undefined : readPayload(row, type);
}

/** `readPresentPayload` for a page that must still answer: a damaged payload reads as nothing too. */
export function readTolerantPayload<T extends KnownEventType>(
  row: { payload_json?: unknown } | undefined,
  type: T,
): EventPayload<T> | undefined {
  try {
    return readPresentPayload(row, type);
  } catch {
    return undefined;
  }
}
