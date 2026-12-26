import { z } from 'zod';

import type { JsonRecord, JsonValue } from '../platform/json.js';
import { runGit } from '../worktree/git.js';
import type { ReviewVerdict } from './verdict.js';

const FILTER_DECISIONS = ['keep', 'low_confidence', 'drop'] as const;
/** The reason code gives when it drops a finding, whatever the filter model said. */
const NO_SUCH_LINE = 'no such line';

type Finding = ReviewVerdict['findings'][number];

export interface FilteredFinding extends Finding {
  decision: (typeof FILTER_DECISIONS)[number];
  reason: string;
}

/** A finding the model judges, under its 1-based place in the reviewer's list. */
export interface NumberedFinding extends Finding {
  number: number;
}

export const FILTER_OUTPUT_SCHEMA: JsonRecord = {
  type: 'object',
  additionalProperties: false,
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['finding', 'decision', 'reason'],
        properties: {
          finding: { type: 'integer', minimum: 1 },
          decision: { type: 'string', enum: [...FILTER_DECISIONS] },
          reason: { type: 'string' },
        },
      },
    },
  },
};

const replySchema = z.strictObject({
  findings: z.array(
    z.strictObject({
      finding: z.number().int(),
      decision: z.enum(FILTER_DECISIONS),
      reason: z.string().trim().min(1),
    }),
  ),
});

export type FilterReply = z.infer<typeof replySchema>['findings'];

/** The filter's reply, or why it is not one. Every asked finding needs a decision; a number nobody asked about is ignored. */
export function parseFilterReply(
  value: JsonValue,
  asked: readonly NumberedFinding[],
): { ok: true; reply: FilterReply } | { ok: false; parseError: string } {
  const result = replySchema.safeParse(value);
  if (!result.success) return { ok: false, parseError: 'the filter reply does not match the filter schema' };
  const missing = asked.filter(({ number }) => !result.data.findings.some((row) => row.finding === number));
  if (missing.length > 0) {
    return { ok: false, parseError: `the filter reply has no decision for finding ${missing.map(({ number }) => number).join(', ')}` };
  }
  return { ok: true, reply: result.data.findings };
}

/** True when `file` is a file at `commit` with at least `line` lines. */
export function hasLine(env: NodeJS.ProcessEnv, worktree: string, commit: string, file: string, line: number): boolean {
  const counted = runGit(env, worktree, ['--literal-pathspecs', '-c', 'core.quotePath=false', 'grep', '-c', '-e', '', commit, '--', file], {
    profile: 'isolated',
  });
  // A directory prints one row per file inside it, so only a row for exactly this path counts.
  const prefix = `${commit}:${file}:`;
  return counted.ok && counted.stdout.startsWith(prefix) && line <= Number(counted.stdout.slice(prefix.length));
}

/** The findings that point at a line of the commit, which the model then judges. */
export function findingsAtHead(env: NodeJS.ProcessEnv, worktree: string, commit: string, findings: readonly Finding[]): NumberedFinding[] {
  return findings.flatMap((finding, index) =>
    finding.file !== undefined && finding.line !== undefined && hasLine(env, worktree, commit, finding.file, finding.line)
      ? [{ ...finding, number: index + 1 }]
      : [],
  );
}

/** Every reviewer finding with its decision. Code's drop wins over the model, which cannot bring a finding back. */
export function applyFilter(findings: readonly Finding[], atHead: readonly NumberedFinding[], reply: FilterReply): FilteredFinding[] {
  return findings.map((finding, index) => {
    const row = atHead.some(({ number }) => number === index + 1) ? reply.find((item) => item.finding === index + 1) : undefined;
    return row === undefined
      ? { ...finding, decision: 'drop', reason: NO_SUCH_LINE }
      : { ...finding, decision: row.decision, reason: row.reason.replace(/\s+/g, ' ') };
  });
}
