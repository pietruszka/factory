---
title: Verifiers (FAC-76)
description: Plan conformance, the acceptance-criterion check and, for a bug, the reproduction check run as code after the gates, the two fix loops, the stored rows and stops, and the shadow plan-approval verdict shown by factory status.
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
- **Acceptance-criterion check.** One row per criterion, item `ac-<n>`. A manual row is ok with the note `manual check`: code cannot verify it. A test row needs the file in the worktree, the frozen sha256 from this run's FrozenTests record (`frozen-tests.json` only when this run logged `frozen_tests`; a leftover file from an earlier run is ignored; flow H has no such record and skips this comparison), and that named test in the latest test gate's report (`gates.test_report` on the repo, read by `src/gates/junit.ts`). `GateSuite.latestTestRows` returns every check row on that latest test-gate event, or `undefined` when the test gate has not run. The name matches the bare test or the suite title joined with ` > `. A missing name, a skip, a failure, an error, or more than one match is not ok. The notes are `<file>::<name> is not in the test report`, `was skipped`, `failed`, `errored` and `is ambiguous`. When the merged config has no `gates.test_report` and the plan has at least one test criterion, `GateSuite.isTestReportMissing` is true and verifying stops at once as `needs_human` (`verify_failed`, `where` `gates.test_report`) before any verifier round or `verify-fix` step. A manual-only plan does not need the key. When the key is set but the file is missing or does not parse, there is no `gates.test_report` row, the note is `not verified per test: no test report`, and that failure still spends the two verify-fix loops, then stops `needs_human`. A named test that passed stays ok when another stored test failed. On flow H the mapped test is one the repo already has. A mapped file that is not in the worktree fails its row as `<file> is missing`, and a change to it must match `allowed_paths` like any other path.

- **Reproduction check (flow E only).** Verifier name `repro`, two rows. `repro-unchanged` is ok when the sha256 of the reproduction test equals the one frozen when the test was seen failing. `repro-green` is ok when `gates.test_one` for that test exits 0 on the final tree; its note is `exit <code>` or `the command timed out`. The command runs before the write-scope guard of the round, like a gate, and its output goes to `evidence/repro/verify-<n>.txt`. A failure sends the end of that output to the builder. When `gates.test_one` was removed from the config, verifying stops at once as `needs_human` (`verify_failed`, `where` `gates.test_one`).

## Failure and fix

A failed round goes back to the builder as step `verify-fix-1`, then `verify-fix-2`, in the same phase. The prompt names each failing verifier and the reason. After each fix `GateSuite.runAll` runs every configured gate again from the first, still in `verifying`, and then the verifiers run again. A fix that changed the tree writes `evidence/diff.patch` again.

The third failure is `verify_failed` (exit 1). The run is `needs_human`. The report names that check and every failing row, joined by `; ` (a single failing row stays one `item: note`). Review and the pull request do not run. A fix step that stops is `verify_fix_breach` (exit 3) or `verify_fix_stopped` (exit 1).

A verifier round uses role `verifier`, which may change nothing. A changed file is `verify_breach` (exit 3). See [Write scope](/reference/write-scope).

## When the verifiers pass

The run moves to `reviewing` and the reviewer runs there. See [Review](/reference/review).

`factory resume` re-enters the verifiers when the run stopped in `verifying`. See [factory resume](/reference/resume).

## Shadow verdict

`factory plan` and `factory revise` store one shadow verdict for every plan that is valid enough to wait for approval, keyed by the plan hash. Rows: `front_matter`, `ac_map`, `paths_in_tier` (every `allowed_paths` entry is inside the run's tier) and `blocking_questions`. It never blocks and never approves. `factory status <ticket>` shows it next to whether that same hash is approved; see [factory status](/reference/status#shadow-verdict).
