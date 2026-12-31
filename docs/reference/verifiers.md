---
title: Verifiers (FAC-76)
description: Plan conformance, the acceptance-criterion check, the reproduction check for a bug and the mockup check for a UI ticket run as code after the gates, the fix loop, the stored rows and stops, and the shadow plan-approval verdict shown by factory status.
---

# Verifiers (FAC-76)

After the gates pass, `factory run` checks the worktree with code, not with a model. The pure checks are in `src/verify/verifier.ts` and the loop is in `src/run/verifying.ts`. There is no new `factory` command.

```mermaid
flowchart LR
  runVerifying["src/run/verifying.ts runVerifying"] --> openGateSuite["src/gates/suite.ts openGateSuite"]
  openGateSuite --> missing["GateSuite.isTestReportMissing"]
  openGateSuite --> latest["GateSuite.latestTestRows"]
  openGateSuite --> runAll["GateSuite.runAll"]
  runAll --> runGate["src/gates/gate.ts runGate"]
```

Verifying opens a `GateSuite` for the missing-report stop, the latest test-gate rows, and the gate rerun after each verify fix.

## The verifiers

They run in phase `verifying`, after the gates. Each stores one `verifier` event ([Event log](/reference/event-log)) and one check row per item; the gate column is the verifier name.

- **Plan conformance.** One row per file that differs from the run's base commit, in sorted path order. A path passes when it matches `allowed_paths` or is a frozen test path, and does not match `deny_paths`; deny wins. A build that changed nothing has no rows and fails as `inspected_nothing`.
- **Acceptance-criterion check.** One row per criterion, item `ac-<n>`. A manual row is ok with the note `manual check`: code cannot verify it. A test row needs the file in the worktree, the frozen sha256 from this run's FrozenTests record (`frozen-tests.json` only when this run logged `frozen_tests`; a leftover file from an earlier run is ignored; flow H has no such record and skips this comparison), and that named test in the latest test gate's report (`gates.test_report` on the repo, read by `src/gates/junit.ts`). `GateSuite.latestTestRows` returns every check row on that latest test-gate event, or `undefined` when the test gate has not run. The name matches the bare test or the suite title joined with ` > `. When neither matches, a test inside `describe` in a Vitest report, such as `todos > ticks one`, also matches as `ticks one`. A missing name, a skip, a failure, an error, or more than one match is not ok. The notes are `<file>::<name> is not in the test report`, `was skipped`, `failed`, `errored` and `is ambiguous`. When the merged config has no `gates.test_report` and the plan has at least one test criterion, `GateSuite.isTestReportMissing` is true and verifying stops at once as `needs_human` (`verify_failed`, `where` `gates.test_report`) before any verifier round or `verify-fix` step. A manual-only plan does not need the key. When the key is set but the file is missing or does not parse, there is no `gates.test_report` row, the note is `not verified per test: no test report`, and that failure still spends the two verify-fix loops, then stops `needs_human`. A named test that passed stays ok when another stored test failed. On flow H the mapped test is one the repo already has. A mapped file that is not in the worktree fails its row as `<file> is missing`, and a change to it must match `allowed_paths` like any other path.

- **Reproduction check (flow E only).** Verifier name `repro`, two rows. `repro-unchanged` is ok when the sha256 of the reproduction test equals the one frozen when the test was seen failing. `repro-green` is ok when `gates.test_one` for that test exits 0 on the final tree; its note is `exit <code>` or `the command timed out`. The command runs before the write-scope guard of the round, like a gate, and its output goes to `evidence/repro/verify-<n>.txt`. A failure sends the end of that output to the builder. When `gates.test_one` was removed from the config, verifying stops at once as `needs_human` (`verify_failed`, `where` `gates.test_one`).

- **Lockfile check (flow H only).** Verifier name `lockfile`, code in `src/verify/lockfile.ts`. It reads every changed `package-lock.json`, `pnpm-lock.yaml` and `yarn.lock` (Yarn 1 and Berry), at any depth, at the base commit and in the worktree. One row per changed lockfile, item its path. Every added, removed or changed entry must belong to an intended package, else the note is `unintended packages: <names>`. With no changed lockfile there is one row, item `lockfile`, ok, note `lockfile unchanged`.

  An intended package is one whose name is both in the ticket (summary, description or criteria) and under the plan's `# Goal` heading (the first paragraph when there is none), plus everything it depends on in either version. Dependencies and optional dependencies count; peer dependencies do not. A direct dependency of the root or of a workspace is an entry too, so a changed range names that package. A file that cannot be read as its format, including `package-lock.json` version 1 and a symlink, fails with `cannot read this lockfile`.

```mermaid
flowchart LR
  oneRound["src/run/verifying.ts oneRound, flow H"] --> base["textAtCommit: lockfile at base"]
  oneRound --> now["lockfile in the worktree"]
  base --> check["src/verify/lockfile.ts lockfileCheck"]
  now --> check
  ticket["ticket.json and plan.md # Goal"] --> check
  check --> rows["check rows, gate lockfile"]
```

The check compares the two lockfiles and allows a difference only in the packages the ticket and the plan both name, and in their dependencies.

- **Mockup check (a run with `--mockup` only).** Verifier name `mockup`, code in `src/verify/mockup-compare.ts`. Each round compares the new [screenshot](/reference/cli#factory-plan-ticket) with the approved mockup in a fixed 4 by 4 grid. There is one row per region, item `row-<n>-col-<n>` counted from 1. A region fails when more than 2% of its pixels differ. A pixel differs when a colour channel is more than 32 of 255 off, and a transparent mockup pixel counts as white. The note gives the share and the region's place, for example `30.00% of the pixels differ, the limit is 2% (x 0, y 0, 360x225)`.

  The pixel diff always runs and always decides. A vision judge can also fail a region, and cannot pass one that the pixel diff failed. No judge is connected yet, because no way to pass an image to the `visionJudge` model is confirmed ([CLI facts](/reference/cli-facts), item 7), so the result says `vision: not run`.

  The round writes `mockup.png`, `ui-<step>.png`, `diff-<step>.png` (differing pixels in red) and `regions-<step>.json` to `runs/<runId>/verify/`, and the fix prompt names all four. An image that cannot be read stops the run `needs_human` without a fix step.

```mermaid
flowchart LR
  oneRound["src/run/verifying.ts oneRound"] --> capture["src/verify/ui-capture.ts captureUi"]
  capture --> compare["src/verify/mockup-compare.ts compareWithMockup"]
  mockup["context/mockup.png"] --> compare
  judge["UiPorts.judge, not connected"] -.-> compare
  compare --> evidence["runs/&lt;runId&gt;/verify/"]
  compare --> rows["check rows, gate mockup"]
  rows -->|a region failed| fix["verify-fix-&lt;n&gt;"]
```

The screenshot is compared with the mockup in every round, and a failed region goes to the builder through the same fix loop as the other verifiers.

## A plan with several parts

Each [part](/reference/run-state#a-plan-with-several-parts-fac-329) is checked on its own: plan conformance and the criterion check look at the changes since the previous part's commit, and at the paths and criteria of that part. The gates always run on the whole worktree.

The last part also answers for the whole plan. Its rounds check every criterion of the plan and the mockup, so the mockup is checked only after the last part, and again after a fix. When the mockup or a criterion of an earlier part fails there, the fix goes into the last part and may change any path in the plan's `allowed_paths`. The review of the last part comes after that.

## Build gate on flow H

The build gate runs as on any flow when `gates.build` is set. When it is not set, a flow H run logs a warning that `report.md` shows under `## Warnings`: `The build gate is not configured (gates.build).`

## Failure and fix

A failed round goes back to the builder as step `verify-fix-1`, `verify-fix-2` and so on, up to `caps.<flow>.fix_loops` (2 by default), in the same phase. The loop is `runFixLoop` in `src/run/fix-loop.ts`. The prompt names each failing verifier and the reason. After each fix `GateSuite.runAll` runs every configured gate again from the first, still in `verifying`, and then the verifiers run again. Each fix step writes `evidence/diff.patch` again as soon as it ends, also when the run then stops on a cap.

A failure past the limit is `verify_failed` (exit 1). The run is `needs_human`. The report names that check and every failing row, joined by `; ` (a single failing row stays one `item: note`). Review and the pull request do not run. A fix step that stops is `verify_fix_breach` (exit 3) or `verify_fix_stopped` (exit 1).

A verifier round uses role `verifier`, which may change nothing. A changed file is `verify_breach` (exit 3). See [Write scope](/reference/write-scope).

## When the verifiers pass

The run moves to `reviewing` and the reviewer runs there. See [Review](/reference/review).

`factory resume` re-enters the verifiers when the run stopped in `verifying`. See [factory resume](/reference/resume).

## Shadow verdict

`factory plan` and `factory revise` store one shadow verdict for every plan that is valid enough to wait for approval, keyed by the plan hash. Rows: `front_matter`, `ac_map`, `paths_in_tier` (every `allowed_paths` entry is inside the run's tier) and `blocking_questions`. It never blocks and never approves. `factory status <ticket>` shows it next to whether that same hash is approved; see [factory status](/reference/status#shadow-verdict).
