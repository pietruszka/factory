---
title: Run state (FAC-20)
description: The run state machine and step runner - statuses, legal transitions, passed and canPassFromReport, checkpoints, retry and loop limits, stale runs, one active run, and what is deferred.
---

# Run state (FAC-20)

A run is always in exactly one status. This page covers the code that moves it between statuses and runs worker steps with checkpoints. The code is `src/run-state/`. It is a library; [`factory run`](/reference/cli#factory-run-ticket) is the command that plans a ticket, or builds it once the plan is approved. On an `awaiting_approval` run, `factory run` calls `openPlanApproval(run).assertCurrent()`, then `assertTicketUnchanged`, then `preflight`, and does not change the status when one of them refuses. Its build step has the step id `build` and the role `builder`, and a clean step stops the run at `needs_human`. [`factory status`](/reference/status) only reads runs and shows a run whose process is gone as stale without changing its status. [`factory kill`](/reference/kill) moves a run to `killed` through `transition`, and [`factory resume`](/reference/resume) continues a stopped run from its checkpoints.

`transition` is the only production writer of `runs.status`. It calls the storage helper `updateRunStatus` from the [event log](/reference/event-log) after it has checked that the move is legal. The storage helper itself still accepts any known status; tests may use it to arrange a state, production code must not.

## Statuses

- **Phases**, in happy-path order. Flows A and H: `preflight`, `routing`, `planning`, `awaiting_approval`, `building`, `gating`, `verifying`, `reviewing`, `opening_pr`. Flow E inserts `reproducing` after `awaiting_approval`. Flow F is `preflight`, `routing`, `gating`, `reviewing`, `drafting` (only `factory review` starts F). Flow C is `preflight`, `routing`, `context`, `grilling`, `mockup`, `awaiting_mockup_approval`, with `changes_requested` as a side step (only `factory refine` starts C; a ticket without UI passes through `mockup` without a drawing). An unknown flow uses the A/H list.
- **Done**: `passed`, or `approved` for flow C.
- **Stop statuses**: `refused`, `config_drift`, `needs_human`, `cannot_reproduce`, `budget`, `timeout`, `cost_missing`, `breach`, `killed`, `interrupted`, `abandoned`.

A run ends when it is `passed`, `approved` or in a stop status. It is never left in a phase when a driver returns, except in `awaiting_approval` and `awaiting_mockup_approval`, where it waits for a person.

```mermaid
stateDiagram-v2
  [*] --> preflight
  preflight --> routing
  routing --> planning: A H E
  routing --> gating: F
  planning --> awaiting_approval
  awaiting_approval --> building: A H
  awaiting_approval --> reproducing: E
  reproducing --> building
  building --> gating
  gating --> verifying: A H E
  gating --> reviewing: F
  verifying --> reviewing
  reviewing --> opening_pr: A H E
  reviewing --> drafting: F
  opening_pr --> passed
  drafting --> passed
  routing --> context: C
  context --> grilling
  grilling --> mockup
  mockup --> awaiting_mockup_approval
  awaiting_mockup_approval --> changes_requested
  changes_requested --> awaiting_mockup_approval
  awaiting_mockup_approval --> approved
```

The diagram is the legal happy-path edges. A jump from `awaiting_approval` to `building` on flow E is `illegal_transition`. After a flow E approval, `factory run` enters `reproducing` and leaves it for `building` only when the planned test failed.

## Building without new tests (flow H)

A chore is judged by the tests the repo already has. After a flow H approval, `factory run` moves the run to `building` and the first step is `build`. `runFrozenTests` returns at once, so there is no `write_tests` step and no `frozen-tests.json`, even when the plan maps a criterion to a test. The mapped tests are checked in `verifying` ([Verifiers](/reference/verifiers#the-verifiers)). The approval is still required: a missing or changed one is refused as on flow A.

## Reproducing (flow E)

`runReproducing` (`src/run/reproducing.ts`) runs after the install and before any other builder step.

```mermaid
flowchart TD
  Build["runBuild"] --> Done{"last repro event ok"}
  Done -->|yes| Building["building"]
  Done -->|no| Write["write_repro, scope: the repro.test file"]
  Write -->|breach or a cap| Stop["breach, budget, timeout"]
  Write --> Type["gates.typecheck"]
  Type -->|fails| Record["attempt-n.txt and a repro event"]
  Type -->|passes| One["gates.test_one"]
  One --> Record
  Record -->|named test failed| Building
  Record -->|attempts left| Write
  Record -->|none left| Cannot["cannot_reproduce"]
```

The builder writes the test and code decides. An attempt counts as a reproduction only when the typecheck gate passes, the one-test command exits non-zero, and its output marks the named test as failed. A file that does not compile or load is not a reproduction. The output marks that are read are those of vitest, jest, mocha and TAP.

- The run gets `1 + caps.E.fix_loops` attempts in total (3 by default). A resume does not add any.
- A confirmed attempt is never repeated on resume. A test that was written but not yet run is only run.
- When a cap is reached the stop is `budget` or `timeout`, also when the last attempt used up the minutes.
- With no `gates.test_one` the run stops `needs_human` before the builder starts.
- The test file is frozen as soon as it is confirmed: `frozen-tests.json` gets its sha256 with `kind: repro`. A later edit or delete is a `breach`. See [Write scope](/reference/write-scope#frozen-acceptance-tests).
- When the plan maps a criterion to another test in the same file, `write_repro` is asked to write that test too, because the file is frozen afterwards.

## A plan with several parts (FAC-329)

`runBuild` in `src/run/build.ts` builds the [parts](/reference/plan-contract#parts-of-a-plan-fac-328) of a flow A plan in order, in the run's one worktree.

```mermaid
flowchart LR
  T["p2-write_tests"] --> B["p2-build"] --> G["gating"] --> V["verifying"] --> R["reviewing"]
  R -->|"not the last part"| N["nextPart: commit,\npart_committed, part_started"]
  N -->|"building"| T
  R -->|"last part"| E["explorer"] --> O["opening_pr: commit the last part,\npush, one draft PR per part"]
```

Each part has its own tests, builder session, fix loops, caps and commit. The run goes back from `reviewing` to `building` only when `nextPart` has committed a part.

- The `part_started` event names the current part and the commit its diff starts from. `run.part()` reads the latest one. The commit of a finished part is in its `part_committed` event. Both are written only for a plan with several parts.
- Step ids and verifier rounds start with the part: `p2-build`, `p2-fix-1`, `p2-review-1`. A plan with one part keeps `build`, `fix-1` and `review-1`. The explorer runs once, after the last part, as `explore-1`.
- `planOfPart` in `src/run-state/parts.ts` narrows the approved plan to the paths and checks of the part. The builder's prompt names the part, its goal, criteria and paths, and the parts already committed.
- The commit of a part, the start of the next and the move to `building` are saved in one transaction. When the process dies between the git commit and that save, the resume replaces the commit, so a part never has two.
- The last part is committed in `opening_pr`, after the check of the whole plan. No commit of a part changes after it is made.
- Then every part gets its own branch and draft pull request, [linked as a stack](/reference/review#a-stack-with-one-draft-per-plan-part-fac-330). `builtParts` and `draftPrs` in `src/run-state/parts.ts` read the parts with their commits and event ids, and the saved drafts.
- Every stop names the part, for example `Stopped in part 2 of 3 (Delete a todo).`. A commit that git refuses stops the run `needs_human` as `part_commit_failed`.

## Legal transitions

`transition(context, runId, to)`:

| From | To |
| --- | --- |
| A phase | The next phase in that flow's order, or any stop status. `awaiting_approval` may also move back to `planning` (a revision); `building` may not. On flow E, `awaiting_approval` moves to `reproducing`, not `building`. |
| The last phase of that flow (`opening_pr`, or `drafting` on F) | `passed`, but only when `canPassFromReport` is true, and for flow A an approving `review` event and a `draft_pr` event exist (below). |
| `awaiting_mockup_approval` (flow C) | `approved`, `changes_requested`, or any stop status. Never `passed`. |
| `changes_requested` (flow C) | `awaiting_mockup_approval`, or any stop status. |
| A stop status other than `refused`, `breach` and `abandoned` | The phase the run left (library continue), or `abandoned`. From `killed` the phase needs `{ resume: true }`; without it the move is refused as `run_killed` (exit 1). See [factory kill](/reference/kill#what-the-running-command-does). |
| `passed`, `approved`, `refused`, `breach`, `abandoned` | Nothing. These are not resumable. |

- Moving to the status the run already has is a no-op: no write and no history entry.
- An illegal move is a `FactoryError` with code `illegal_transition`, exit 2, and a next action that lists the legal targets. The stored status is unchanged.
- Each real move writes one `events` row of type `run_status` with the old and new status. Continue reads the phase that was left from the latest such row. When the status was set without `transition`, the phase is unknown and any phase is accepted.
- `ended_at` is set when the run moves to `passed`, `approved` or to a stop status.

### `passed` and the report

`passed` is allowed only from the last phase of that flow (`opening_pr`, or `drafting` on F), and only when `canPassFromReport(runFolder)` is true: the `report.md` in the run folder names a flow with a defined required list, lists every required artifact as present, and each of them is still a file on disk (see [Run folder](/reference/run-folder)). Flow A also needs a `review` event whose `outcome` is `approve` and a `draft_pr` event, one for each plan part. Otherwise `transition` throws `passed_refused` (exit 2, with a next action) and the status stays `opening_pr`.

## Steps and checkpoints

`runSteps({ run, runtime, phase, cwd, steps })` moves the run into `phase`, then starts each step through `WorkerRuntime.start`.

- Before a step starts, a `steps` row is written as `running` with its `input_hash` (SHA-256 of role, model, prompt, read-only flag and output schema).
- Before `WorkerRuntime.start`, a non-empty prompt is written with `savePrompt` (redaction stays in that function), using `repo`, `ticket` and `runId` from the run. Attempt 1 is `runs/<runId>/prompts/<step>.md`. Attempt 2 and later, including the malformed retry, are `runs/<runId>/prompts/<step>-<attempt>.md`. A skipped step and an empty prompt write nothing. Gate commands and verifier checks do not go through `runSteps`.
- With `writeScope`, a worker that throws is checked too. A forbidden edit makes it a `breach`; otherwise the error goes on ([Write scope](/reference/write-scope#check-after-a-step)).
- When it finishes, the same row is written with `done` or `failed`, its `exit_reason`, its `cli_session_id` when the worker reported one, and `ended_at`. This happens before the next step starts. No column was added.
- A step that already has a `done` row is skipped on a later call (continue), so the worker is not started again and no second `processes` row is added for it. The skip does not compare input hashes. A step that did not finish gets a new attempt number.
- The result is `{ status, ran, skipped }`.

A step that does not finish moves the run to a stop status: `exitReason` `timeout` gives `timeout`, `budget` gives `budget`, `killed` gives `killed`, anything else gives `needs_human`. A worker that never succeeds is therefore started once, not in a loop. A worker that hangs is stopped by the step's `timeoutMs` (default 15 minutes, trimmed to the wall-clock left in the run, from `Deps` timers), and the run becomes `timeout`. The plan step sets `timeoutMs` to `budget.remainingMs()`, so the planner may run for the flow's remaining wall-clock rather than that 15 minute default.

`runSteps` also takes an optional `writeScope` argument. With it, each attempt is snapshotted before and checked after the worker, and a step that writes outside its role's scope ends as `breach`; see [Write scope](/reference/write-scope).

### A stopped step

Every stage of `factory run`, `plan`, `revise`, `resume`, `refine` and `review` ends a stopped step through `stopStage(run, status, stage)` in `src/run/stage-stop.ts`. The stage gives its error code, the step name and, for flows C and F, its own next step.

```mermaid
flowchart LR
  steps["runSteps"] -->|"stop status"| stage["stopStage"]
  stage --> has{"hasRunStop"}
  has -->|"no"| save["stop: run_stop with the next step"]
  has -->|"yes, from a cap"| report["writeReport, with a worktree"]
  save --> report
  report --> error["FactoryError: exit 3 for breach, else 1"]
  save --> status["factory status: Next line"]
```

`hasRunStop` in `src/session/run.ts` looks only at the current stop, so a second stop after a resume saves its own next step. Without a next step from the stage, a `breach` saves `factory run <ticket>`, a stop before the build names abandon and plan, and any other stop names `factory resume <ticket>`, with `--minutes +15` for a `timeout`.

## Retry and loop limits

- **Malformed structured output.** The step is retried exactly once, in the same call, with the parse error added to the prompt and `resumeSessionId` set when the first attempt reported a session. A retry that returns valid output finishes the step and the run stays in its phase. A second malformed result ends the step as `failed` with `exit_reason` `schema_invalid` and the run as `needs_human`.
- **Fix, verify-fail, revision and review loops.** `enterLoop(context, runId, kind, limit)` allows `limit` loops per kind and records each as an `events` row of type `loop`. `runFixLoop` passes `caps.<flow>.fix_loops` and starts at the round after the loops already recorded, so a resume checks the last fix before it goes on; `factory revise` passes 2. The next call returns `{ allowed: false, count: <limit + 1> }` and moves the run to `needs_human`.

With the optional `budget` argument, `runSteps` also records usage, enforces the dollar and wall-clock caps and ends a step as `cost_missing` when usage is missing. See [Caps and cost](/reference/caps).

## One active run

`startRun(context, runInput)` inserts the run in `preflight` through the `runs_one_active` index. While another run of the same repo and ticket is not `passed`, `approved`, `refused`, `breach` or `abandoned`, the insert is refused as `run_already_active` (exit 2); its next action names `factory status`, then `factory resume <ticket>` after building, or `factory abandon <ticket>` then `factory plan <ticket>` before building. No second run row is written.

## Starting a run

`openRunIntake` in `src/run/run-intake.ts` is how `factory plan`, `factory refine` and `factory review` start a run. Each command reads its ticket, decides the route and passes it in.

```mermaid
flowchart LR
  P["planTicket in run/enter.ts"] --> I["openRunIntake: startRun, route event"]
  R["refine in run/refine.ts"] --> I
  V["intake in run/review-intake.ts"] --> I
  I --> S["prepare: preflight, run folder, ticket.json, the command's own steps, worktree"]
  S --> O["open run"]
  S -->|"a step fails"| X["refused, run_stop"]
```

A start step that fails ends the run as `refused`, so the ticket's slot is free and the same command can run again without `factory abandon`. The original error is shown and its next action is saved in `run_stop`; an error without one gets `Run factory ... again.` A run that preflight already stopped keeps that status, for example `config_drift`, and gets no second stop. A failure after the start phases (`preflight`, `routing` and, on flow C, `context`) is not a failed start.

## Continue and resume

`runSteps` skips a step whose latest attempt is `done`; a step whose latest attempt is not done gets a new attempt. `rerun` lists step ids that are started again even though they are done, and `StepSpec.resumeSessionId` passes the CLI session an earlier attempt stored to the first new attempt of a step. `phaseToResume` returns the phase a stopped run left. [`factory resume`](/reference/resume) uses all three.

## Preflight

The `preflight` library in [Preflight](/reference/preflight) checks a run in `preflight` and records a `preflight` event. A pass leaves the status as `preflight`. A config drift moves the run to `config_drift`, and a version, model or protected-folder failure moves it to `refused`, both through `transition`. The stub pipeline does not call it.

## Stub pipeline

`runStubPlan` and `runStubBuild` in `src/run-state/stub-pipeline.ts` exist for tests. They drive one run with a fake worker: `preflight` to `routing` to `planning` with a stub plan step, then `awaiting_approval`. After an approval was recorded by the test (`runStubBuild` binds the run with `runById` and calls `openPlanApproval(run).assertCurrent()`: `approval_missing` without one, `plan_changed_since_approval` when `plan.md` changed after it), one stub build step runs, the later phases are entered without work, a stub diff and the report are written, and the run becomes `passed` when `canPassFromReport` allows it. The helper writes a stand-in approving `review` and a stand-in `draft_pr` (number 1) so the flow A guard can succeed. It becomes `needs_human` when the required artifacts are missing. A build step that fails or times out ends the run in the matching stop status.

## Plan step

`runPlan` in `src/run-state/plan.ts` runs the Flow A planning step for a run that is already in `routing`. It runs the one `planner` step through `runSteps` with the required `writeScope` and `cost`, so the worker may change worktree `plan.md` and nothing else. The prompt comes from `plannerPrompt` and names the context pack. After a clean step, `validatePlan` checks `plan.md`; one invalid plan is retried with a second `runSteps` call, and a second one ends the run `needs_human` and returns `{ status, error }`. Only a valid plan is copied into the run folder, from the bytes just validated. `runPlan` restores the worktree path to its pre-step bytes, or removes it when it did not exist, on every exit: a valid plan, a second invalid plan, a symlink, a breach, or any other early stop. A valid plan moves the run to `awaiting_approval` and returns `{ status, next, nextCommand }` with `factory approve <ticket>`, or no `nextCommand` and the blocking `questions`. `factory revise` calls `runPlan` again with `revise`: the current plan is written to the worktree after the snapshot and the first attempt passes `rerun: ['plan']`. See [Plan contract](/reference/plan-contract). A missing worktree `plan.md` ends the run as `needs_human`. Any earlier stop, including `breach`, returns only `{ status }` and copies nothing. The stub pipeline above is unchanged.

## Retention

`factory clean` reads `runs.ended_at` when the status is `breach` or `refused` and never changes a run's status; it does not call `transition` or `killRun`. See [factory clean](/reference/clean).

## Deferred

- `factory outcome` records an outcomes row for the latest ended run. See [The factory command](/reference/cli#factory-outcome). `factory plan` does the ticket intake and moves the run to `routing` as flow A; a flow classifier, real gates, verifiers, reviewer and opening a draft pull request stay deferred.
- `factory run` calls `assertTicketUnchanged` with the stored `ticket.json` snapshot; `factory plan` and `runStubBuild` do not call it.
