---
title: Code gates (FAC-75)
description: The repo's own lint, typecheck, test, build and e2e commands run in the worktree after the build, the two fix loops, the stored evidence, and the stops.
---

# Code gates (FAC-75)

After the builder step and a saved `evidence/diff.patch`, `factory run` runs the repo's own check commands. The code is `src/gates/gate.ts` (one command) and `src/run/gating.ts` (the round and the fix loop). There is no new `factory` command.

## Which commands run

The commands come from `gates` in the repo config and run in the worktree at `gates_cwd`, in the order lint, typecheck, test, build, e2e. `build` and `e2e` run only when set to a non-empty string; an omitted or `null` value is skipped. A round stops at the first failure.

## Judgement

The exit code decides. Exit 0 passes. Any other exit fails. A command still running after its timeout is killed and fails the check; its note is `timeout after <ms> ms`. Each command gets at most 600000 ms, and never more than the wall-clock left in the run.

`judgeGate` takes the check rows of a gate. No rows is `inspected_nothing` and not ok; otherwise the gate passes only when every row is ok. The runner always stores one row per command, so a command cannot produce zero rows.

## Evidence

- The output (stdout and stderr in arrival order) is redacted and written to `evidence/gates/<gate>-<n>.log`, mode 0600. `n` counts the runs of that gate in this run, from 1.
- One `gate` event per command (see [Event log](/reference/event-log)).
- One check row per command, item `gates.<name>`, note `exit <code>` or `timeout after <ms> ms`.

## Fix loop

A failed gate goes back to the builder as step `fix-1`, then `fix-2`, in the same CLI session when one was stored. The prompt names the check, the reason and the redacted output; only the last 8000 characters of the output are sent, after a marker line when the output was cut. After each fix every configured gate runs again from the first. A fix counts against the same dollar cap as the build and uses the same protected paths, frozen tests included. A fix that changed the tree writes `evidence/diff.patch` again.

The third failure is `gates_failed` (exit 1). The run is `needs_human`, the report names the check, and review and the pull request do not run. A fix step that stops as `breach`, `budget`, `timeout` or any other stop is `fix_breach` (exit 3) or `fix_stopped` (exit 1), the same way the build step is.

## When the gates pass

The run moves to verifying. Plan conformance and the acceptance-criterion check run there. See [Verifiers](/reference/verifiers).

`factory resume` is unchanged. It still runs the stub stages and does not run these gates; see [factory resume](/reference/resume).

The production runner is `createGateCommandRunner` in `src/ports/shell-command.ts`; see [Ports](/reference/ports). The repo config is trusted, so a gate command runs through the shell with the caller's permissions and is not sandboxed.
