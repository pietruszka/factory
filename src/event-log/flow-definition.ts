import type { EVENT_PAYLOAD_SCHEMAS, EventPayload } from './payloads.js';
import type { ALL_PHASES, RunStatus } from './schema.js';
import type { StepKind } from './step-id.js';

/** The phases and steps of each flow as plain data. The inspector page loads this file, so it only has type imports. */

type Phase = (typeof ALL_PHASES)[number];
type LoopKind = EventPayload<'loop'>['kind'];

export interface FlowStep {
  id: string;
  title: string;
  by: 'code' | 'planner' | 'builder' | 'reviewer' | 'explorer' | 'human' | 'end';
  about: string;
  /** The run statuses in which the run works on this step. Empty for work after the run. */
  during: readonly RunStatus[];
  /** The worker step it stands for. */
  kind?: StepKind;
  /** The event that code writes about it. */
  event?: keyof typeof EVENT_PAYLOAD_SCHEMAS;
  /** The `loop` events that count this step. */
  loop?: LoopKind;
  /** The earlier step the run can go back to from here. */
  backTo?: string;
  /** Runs only after a failure or a change request. */
  detour?: true;
  /** A run can finish without it. */
  optional?: true;
  /** In a plan with several parts it runs again for each part. Any other step runs once. */
  perPart?: true;
  /** `about` in a plan with several parts. */
  aboutParts?: string;
}

interface FlowStage {
  title: string;
  phases: readonly Phase[];
  steps: readonly FlowStep[];
}

export interface FlowDefinition {
  title: string;
  stages: readonly FlowStage[];
}

const ROUTE: FlowStep = {
  id: 'route',
  title: 'preflight + routing',
  by: 'code',
  about: 'Checks the config and the tools, then picks the flow and the tier.',
  during: ['preflight', 'routing'],
  event: 'route',
};
const PLAN: FlowStep = {
  id: 'plan',
  title: 'plan',
  by: 'planner',
  about: 'Writes plan.md and the context pack.',
  during: ['planning'],
  kind: 'plan',
};
const APPROVAL: FlowStep = {
  id: 'approval',
  title: 'awaiting_approval',
  by: 'human',
  about: 'A person approves this exact plan, by its sha256.',
  during: ['awaiting_approval'],
};
const SETUP: FlowStep = {
  id: 'setup',
  title: 'ticket_check + setup',
  by: 'code',
  about: 'Checks that the ticket did not change, then installs in the worktree.',
  // The status changes to building only after the install.
  during: ['awaiting_approval'],
  event: 'worktree_install',
  aboutParts: 'Checks that the ticket did not change, then installs in the worktree. Runs once, before part 1.',
};
const BUILD: FlowStep = {
  id: 'build',
  title: 'build',
  by: 'builder',
  about: 'Implements the plan inside allowed_paths. Saves diff.patch.',
  during: ['building'],
  kind: 'build',
  perPart: true,
};
const GATES: FlowStep = {
  id: 'gates',
  title: 'gating (lint..build)',
  by: 'code',
  about: 'Runs the configured gates from lint.',
  during: ['gating'],
  event: 'gate',
  perPart: true,
};
const FIX: FlowStep = {
  id: 'fix',
  title: 'fix',
  by: 'builder',
  about: 'Runs only after a failed gate.',
  during: ['gating'],
  kind: 'fix',
  loop: 'fix',
  backTo: 'gates',
  detour: true,
  perPart: true,
};
const VERIFIERS: FlowStep = {
  id: 'verifiers',
  title: 'verifying',
  by: 'code',
  about: 'Checks the diff against the plan and the acceptance criteria.',
  during: ['verifying'],
  event: 'verifier',
  perPart: true,
};
const VERIFY_FIX: FlowStep = {
  id: 'verify-fix',
  title: 'verify-fix',
  by: 'builder',
  about: 'Runs only after a failed verifier.',
  during: ['verifying'],
  kind: 'verify-fix',
  loop: 'verify_fail',
  backTo: 'verifiers',
  detour: true,
  perPart: true,
};
const REVIEW: FlowStep = {
  id: 'review',
  title: 'review',
  by: 'reviewer',
  about: 'A read-only second model checks the plan, the diff and the criteria.',
  during: ['reviewing'],
  kind: 'review',
  perPart: true,
};
const VERDICT: FlowStep = {
  id: 'verdict',
  title: 'Verdict consistency',
  by: 'code',
  about: 'An approval has no blocking finding and no unmet criterion.',
  during: ['reviewing'],
  event: 'review',
  perPart: true,
  aboutParts: 'An approval has no blocking finding and no unmet criterion. Then code commits the part.',
};
const REVIEW_FIX: FlowStep = {
  id: 'review-fix',
  title: 'review-fix',
  by: 'builder',
  about: 'Runs only on changes_requested.',
  during: ['reviewing'],
  kind: 'review-fix',
  loop: 'review',
  backTo: 'review',
  detour: true,
  perPart: true,
};
const EXPLORE: FlowStep = {
  id: 'explore',
  title: 'explore',
  by: 'explorer',
  about: 'Looks for each criterion in the running app.',
  during: ['reviewing'],
  kind: 'explore',
  event: 'explorer',
  optional: true,
  aboutParts: 'Looks for each criterion in the running app. Runs once, after the last part.',
};
const OPEN_PR: FlowStep = {
  id: 'draft-pr',
  title: 'opening_pr',
  by: 'code',
  about: 'Commits, pushes the branch and opens a draft PR.',
  during: ['opening_pr'],
  event: 'draft_pr',
  aboutParts: 'Pushes a branch and opens a draft PR for each part.',
};
const PASSED: FlowStep = {
  id: 'passed',
  title: 'passed (exit 0)',
  by: 'end',
  about: 'The run is complete.',
  during: ['passed'],
};
const MERGE: FlowStep = {
  id: 'merge',
  title: 'Owner merges PR',
  by: 'human',
  about: 'The owner reviews the diff and merges the draft PR.',
  during: [],
  event: 'pr_merged',
  aboutParts: 'The owner reviews and merges the draft PRs.',
};

const PLAN_STAGE: FlowStage = {
  title: 'Plan & approve',
  phases: ['preflight', 'routing', 'planning', 'awaiting_approval'],
  steps: [ROUTE, PLAN, APPROVAL],
};
const GATE_STAGE: FlowStage = { title: 'Gates & verify', phases: ['gating', 'verifying'], steps: [GATES, FIX, VERIFIERS, VERIFY_FIX] };
const REVIEW_STAGE: FlowStage = { title: 'Review', phases: ['reviewing'], steps: [REVIEW, VERDICT, REVIEW_FIX, EXPLORE] };
const PR_STAGE: FlowStage = { title: 'Draft PR & end', phases: ['opening_pr'], steps: [OPEN_PR, PASSED, MERGE] };

/** D and G are refused at routing and have no steps of their own. */
export const FLOWS = {
  A: {
    title: 'Small clear story',
    stages: [
      PLAN_STAGE,
      {
        title: 'Build',
        phases: ['building'],
        steps: [
          SETUP,
          {
            id: 'write-tests',
            title: 'write_tests',
            by: 'builder',
            about: 'Writes the planned tests. Code then freezes them.',
            during: ['building'],
            kind: 'write_tests',
            event: 'frozen_tests',
            optional: true,
            perPart: true,
          },
          BUILD,
        ],
      },
      GATE_STAGE,
      REVIEW_STAGE,
      PR_STAGE,
    ],
  },
  // No ticket is routed to B any more. Kept for old runs.
  B: {
    title: 'Large story',
    stages: [{ title: 'Route', phases: ['preflight', 'routing'], steps: [ROUTE] }],
  },
  C: {
    title: 'Refinement',
    stages: [
      {
        title: 'Intake',
        phases: ['preflight', 'routing', 'context'],
        steps: [
          ROUTE,
          { id: 'context', title: 'context', by: 'code', about: 'Builds the context pack.', during: ['context'] },
        ],
      },
      {
        title: 'Grill',
        phases: ['grilling'],
        steps: [
          { id: 'grill', title: 'grill', by: 'planner', about: 'Answers its own questions from the code and drafts the criteria.', during: ['grilling'], kind: 'grill' },
        ],
      },
      {
        title: 'Mockup',
        phases: ['mockup'],
        steps: [
          { id: 'mockup', title: 'mockup', by: 'planner', about: 'Draws the screens. A ticket with no UI skips it.', during: ['mockup'], kind: 'mockup', event: 'mockup_exported', optional: true },
        ],
      },
      {
        title: 'Approve',
        phases: ['awaiting_mockup_approval'],
        steps: [
          { id: 'approval', title: 'awaiting_mockup_approval', by: 'human', about: 'A person approves the decisions, the criteria and the mockup.', during: ['awaiting_mockup_approval'], event: 'mockup_approved' },
          { id: 'changes', title: 'changes_requested', by: 'planner', about: 'Grills and draws again with the feedback.', during: ['changes_requested'], backTo: 'approval', detour: true },
          { id: 'approved', title: 'approved (exit 0)', by: 'end', about: 'The ticket is ready for factory plan.', during: ['approved'] },
        ],
      },
    ],
  },
  E: {
    title: 'Bug or regression',
    stages: [
      PLAN_STAGE,
      {
        title: 'Reproduce (red)',
        phases: ['reproducing'],
        steps: [
          SETUP,
          { id: 'write-repro', title: 'write_repro', by: 'builder', about: 'Writes the planned test on the unchanged source.', during: ['reproducing'], kind: 'write_repro' },
          { id: 'red-run', title: 'Red run (test_one)', by: 'code', about: 'The named test must fail before the fix.', during: ['reproducing'], event: 'repro', backTo: 'write-repro' },
        ],
      },
      { title: 'Build & gate', phases: ['building', 'gating'], steps: [BUILD, GATES, FIX] },
      { title: 'Verify & review', phases: ['verifying', 'reviewing'], steps: [VERIFIERS, VERIFY_FIX, ...REVIEW_STAGE.steps] },
      PR_STAGE,
    ],
  },
  F: {
    title: 'PR review',
    stages: [
      { title: 'Intake', phases: ['preflight', 'routing'], steps: [ROUTE] },
      { title: 'Gates', phases: ['gating'], steps: [GATES] },
      {
        title: 'Review',
        phases: ['reviewing'],
        steps: [
          REVIEW,
          { id: 'filter', title: 'filter', by: 'reviewer', about: 'A second pass drops findings that do not hold.', during: ['reviewing'], kind: 'filter', event: 'review_filter' },
        ],
      },
      {
        title: 'Draft & end',
        phases: ['drafting'],
        steps: [
          { id: 'draft', title: 'drafting', by: 'code', about: 'Writes the review draft. Posts nothing.', during: ['drafting'] },
          PASSED,
        ],
      },
    ],
  },
  H: {
    title: 'Chore',
    stages: [PLAN_STAGE, { title: 'Build', phases: ['building'], steps: [SETUP, BUILD] }, GATE_STAGE, REVIEW_STAGE, PR_STAGE],
  },
} as const satisfies Record<string, FlowDefinition>;
