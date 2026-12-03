---
title: Verifiers (FAC-76)
description: Plan conformance and the acceptance-criterion check run as code after the gates, the two fix loops, the stored rows and stops, and the shadow plan-approval verdict shown by factory status.
---

# Verifiers (FAC-76)

After the gates pass, `factory run` checks the worktree with code, not with a model. The pure checks are in `src/verify/verifier.ts` and the loop is in `src/run/verifying.ts`. There is no new `factory` command.

## The two verifiers

Both run in phase `verifying`, after the gates. Each stores one `verifier` event ([Event log](/reference/event-log)) and one check row per item; the gate column is the verifier name.

- **Plan conformance.** One row per file that differs from the run's base commit, in sorted path order. A path passes when it matches `allowed_paths` or is a frozen test path, and does not match `deny_paths`; deny wins. A build that changed nothing has no rows and fails as `inspected_nothing`.
- **Acceptance-criterion check.** One row per criterion, item `ac-<n>`. A manual row is ok with the note `manual check`: code cannot verify it. A test row needs the file in the worktree, the frozen sha256 from `frozen-tests.json`, and a passing `gates.test` row. That last part is the whole test command, not one test by name.

## Failure and fix

A failed round goes back to the builder as step `verify-fix-1`, then `verify-fix-2`, in the same phase. The prompt names each failing verifier and the reason. After each fix every configured gate runs again from the first, still in `verifying`, and then the verifiers run again. A fix that changed the tree writes `evidence/diff.patch` again.

The third failure is `verify_failed` (exit 1). The run is `needs_human`, the report names the check, and review and the pull request do not run. A fix step that stops is `verify_fix_breach` (exit 3) or `verify_fix_stopped` (exit 1).

A verifier round uses role `verifier`, which may change nothing. A changed file is `verify_breach` (exit 3). See [Write scope](/reference/write-scope).

## When the verifiers pass

The run moves to `reviewing`, then stops `needs_human`, and `factory run` exits 1 as `build_done`. Review and the pull request are not built yet.

`factory resume` is unchanged. It still runs the stub stages and does not run the verifiers; see [factory resume](/reference/resume).

## Shadow verdict

`factory plan` and `factory revise` store one shadow verdict for every plan that is valid enough to wait for approval, keyed by the plan hash. Rows: `front_matter`, `ac_map`, `paths_in_tier` (every `allowed_paths` entry is inside the run's tier) and `blocking_questions`. It never blocks and never approves. `factory status <ticket>` shows it next to whether that same hash is approved; see [factory status](/reference/status#shadow-verdict).
