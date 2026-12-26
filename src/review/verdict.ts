import { z } from 'zod';

import type { JsonValue } from '../platform/json.js';

interface ReviewCriterionStatus {
  ac: number;
  status: 'met' | 'unmet';
  /** Flow F: where the reviewer saw it. */
  file?: string;
  line?: number;
}

interface ReviewFinding {
  severity: 'blocking' | 'minor';
  file?: string;
  line?: number;
  text: string;
}

export interface ReviewVerdict {
  verdict: 'approve' | 'changes_requested';
  criteria: ReviewCriterionStatus[];
  findings: ReviewFinding[];
}

interface ParsedVerdict {
  ok: true;
  verdict: ReviewVerdict;
}

interface RejectedVerdict {
  ok: false;
  parseError: string;
}

type VerdictParse = ParsedVerdict | RejectedVerdict;

export interface ReviewCheck {
  outcome: 'approve' | 'changes_requested';
  problems: readonly string[];
}

interface ReviewPlanCriterion {
  ac: number;
}

const reviewVerdictSchema = z.strictObject({
  verdict: z.enum(['approve', 'changes_requested']),
  criteria: z.array(
    z.strictObject({
      ac: z.number().int().min(1),
      status: z.enum(['met', 'unmet']),
      file: z.string().min(1).optional(),
      line: z.number().int().min(1).optional(),
    }),
  ),
  findings: z.array(
    z.strictObject({
      severity: z.enum(['blocking', 'minor']),
      file: z.string().min(1).optional(),
      line: z.number().int().min(1).optional(),
      text: z.string().min(1),
    }),
  ),
});

/** The reviewer's reply as a verdict, or the reason it is not one. */
export function parseReviewVerdict(value: JsonValue): VerdictParse {
  const result = reviewVerdictSchema.safeParse(value);
  if (!result.success) return { ok: false, parseError: 'the review reply does not match the verdict schema' };
  return { ok: true, verdict: result.data };
}

/**
 * Checks the verdict against itself and the plan. An approve with a blocking finding, an approve that leaves a
 * plan criterion unmet or missing, and a finding without a file or line each force `changes_requested`.
 * A criterion in the reply that the plan does not have is ignored.
 */
export function checkReview(verdict: ReviewVerdict, criteria: readonly ReviewPlanCriterion[]): ReviewCheck {
  const problems: string[] = [];
  if (verdict.verdict === 'approve') {
    if (verdict.findings.some((finding) => finding.severity === 'blocking')) problems.push('approve with a blocking finding');
    for (const criterion of criteria) {
      const row = verdict.criteria.find((item) => item.ac === criterion.ac);
      if (row === undefined || row.status === 'unmet') problems.push(`approve with ac-${criterion.ac} unmet`);
    }
  }
  verdict.findings.forEach((finding, index) => {
    if (finding.file === undefined || finding.line === undefined) problems.push(`finding ${index + 1} has no file and line`);
  });
  return { outcome: problems.length > 0 ? 'changes_requested' : verdict.verdict, problems };
}
