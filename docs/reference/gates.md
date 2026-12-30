---
title: Code gates (FAC-75)
description: The repo's own lint, typecheck, test, build and e2e commands run in the worktree after the build, the fix loop, the stored evidence, and the stops.
---

# Code gates (FAC-75)

After the builder step and a saved `evidence/diff.patch`, `factory run` runs the repo's own check commands. The code is `src/gates/gate.ts` (one command), `src/gates/suite.ts` (the round and the timeout cap), `src/run/gating.ts` (the stage) and `src/run/fix-loop.ts` (the fix loop). There is no new `factory` command.

```mermaid
flowchart LR
  runGating["src/run/gating.ts runGating"] --> openGateSuite["src/gates/suite.ts openGateSuite"]
  openGateSuite --> runAll["GateSuite.runAll"]
  runAll --> runGate["src/gates/gate.ts runGate"]
  runGating --> runFixLoop["src/run/fix-loop.ts runFixLoop"]
  runFixLoop -->|"each round"| runAll
  runFixLoop -->|"a failure"| fixPrompt["GateSuite.fixPrompt"]
```

`runGating` opens a `GateSuite` and hands its round and its fix prompt to `runFixLoop`. The suite runs one command through `runGate`. `runVerifying` and `runReviewing` use the same loop with their own checks.

## Which commands run

The commands come from `gates` in the repo config and run in the worktree at `gates_cwd`, in the order lint, typecheck, test, build, e2e. `build` and `e2e` run only when set to a non-empty string; an omitted or `null` value is skipped. A round stops at the first failure. `gates.test_one` is not part of a round. The [reproduce step](/reference/run-state#reproducing-flow-e) runs it and `gates.typecheck`, and stores no `gate` event for either.

## Judgement

The exit code decides. Exit 0 passes. Any other exit fails. A command still running after its timeout is killed and fails the check; its note is `timeout after <ms> ms`. Each command gets at most 600000 ms, and never more than the wall-clock left in the run. `GateSuite.runAll` re-reads that remaining time before each gate.

`judgeGate` takes the check rows of a gate. No rows is `inspected_nothing` and not ok; otherwise the gate passes only when every row is ok. The runner judges the command row only (`gates.<name>`), so a command cannot produce zero rows and a report row cannot change the exit.

## Evidence

- The output (stdout and stderr in arrival order) is redacted and written to `runs/<runId>/evidence/gates/<gate>-<n>.log`, mode 0600. `n` counts check rows whose item is `gates.<name>`, from 1. Extra report rows do not change `n`. The event `log_path` is that same relative path.
- One `gate` event per command (see [Event log](/reference/event-log)). The payload stays `{ command, exit_code, timed_out, log_path }`.
- One check row per command, item `gates.<name>`, note `exit <code>` or `timeout after <ms> ms`.
- When `gates.test_report` is set, the test gate deletes that file (relative to `gates_cwd`) before the command and reads it after, so a report of an earlier run never counts. A readable file is copied to `runs/<runId>/evidence/gates/test-<n>.xml`, mode 0600, with the same `n` as the log. A parsed report also stores a `gates.test_report` row (note `parsed`) and one `<file>::<name>` row per test. A missing or unreadable file stores no extra rows and no xml. An unparsed file keeps the copy and stores no extra rows.

## Fix loop

A failed gate goes back to the builder as step `fix-1`, `fix-2` and so on, up to `caps.<flow>.fix_loops` (2 by default), in the same CLI session when one was stored. The prompt names the check, the reason and the redacted output; only the last 8000 characters of the output are sent, after a marker line when the output was cut. After each fix every configured gate runs again from the first. A fix counts against the same dollar cap as the build and uses the same protected paths, frozen tests included. Each fix step writes `evidence/diff.patch` again as soon as it ends, also when the run then stops on a cap.

A failure past the limit is `gates_failed` (exit 1). The run is `needs_human`, the report names the check, and review and the pull request do not run. A fix step that stops as `breach`, `budget`, `timeout` or any other stop is `fix_breach` (exit 3) or `fix_stopped` (exit 1), the same way the build step is.

## When the gates pass

The run moves to verifying. Plan conformance and the acceptance-criterion check run there. See [Verifiers](/reference/verifiers).

`factory resume` re-enters these gates when the run stopped in `gating`. See [factory resume](/reference/resume).

The production runner is `createGateCommandRunner` in `src/ports/shell-command.ts`; see [Ports](/reference/ports). The repo config is trusted, so a gate command runs through the shell with the caller's permissions and is not sandboxed. A gate has a `processes` row while it runs, so [`factory kill`](/reference/kill) stops it.
