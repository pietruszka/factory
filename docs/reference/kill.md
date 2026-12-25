---
title: factory kill
description: What factory kill does - the polite stop, the escalation, recycled pids, the kept worktree, and what resume means for a killed run.
---

# factory kill

`factory kill <ticket>` stops the run of a ticket in the current checkout. The code is `killRun` in `src/kill/kill-run.ts` and the command in `src/cli/kill.ts`. The command is a thin wrapper: it finds the run and calls `killRun` with that `Run`. See [The factory command](/reference/cli#factory-kill-ticket) for the arguments, output and error codes.

## What `killRun` does

1. Reads the run's `processes` rows that have no `ended_at`.
2. Calls `Spawner.termTree(pid, command)` on each. This sends `SIGTERM`, children first, and only when [`ProcessTable.stillMatches`](/reference/ports) says the pid still runs the recorded command.
3. Waits up to the grace for those trees to exit. The grace is 10 seconds by default (the FR-31 estimate, not a minimum). It looks again every 50 ms with `Deps.sleep`, so a tree that is already gone ends the wait at once. The dead pid is not signalled again. Step 4 still runs for that row.
4. Calls `Spawner.killTree(pid, command)` (`SIGKILL`) on every row whose `termTree` returned `killed`. A recorded pid that still matches its command is signalled children first, then the parent, and so is any other process still in that pid's process group. A recorded pid that is already gone stays null in the `killed` event's `kill` field. `killTree` still SIGKILLs processes whose process group is that pid, which reaps a descendant reparented during the polite stop.
5. `stopRunProcesses` sets `ended_at` on those process rows. Then `killRun` moves the run to `killed` with `transition`. When it is about to append a `killed` event, it first sets every `steps` row of this run whose status is `running` to `failed`, `exit_reason` `killed`, and `ended_at` now. A `done`, `failed`, or `pending` row is left as it is. Then it appends the `killed` event whose payload lists each pid with the `termTree` and `killTree` results. The step update and the event are two writes, not one transaction.

```mermaid
flowchart TD
  Cli["cli/kill.ts"] --> Kill["killRun"]
  Kill --> Stop["stopRunProcesses"]
  Stop --> Term["Spawner.termTree"]
  Term --> Tree["Spawner.killTree"]
  Tree --> End["endProcess"]
  End --> Tr["transition to killed"]
  Tr --> Ev["killed event"]
```

The diagram shows `killRun` taking the `Run` from the command, reaping through `stopRunProcesses`, ending the process rows, then moving the run to `killed` and writing the event.

`killRun` takes a `Run` and an optional `graceMs`, so tests use a short wait on a fake clock instead of 10 seconds. It never calls `process.kill`; the spawner does.

## Recycled pids

When the recorded pid now runs another command, `termTree` and `killTree` return `pid_reused` and send no signal. The run still moves to `killed` and its process rows are ended.

## Orphans

`spawn` starts the worker detached, so its pid is the process group id. A child it starts stays in that group after the worker exits and the child is reparented. `termTree` records the group with `ps -A -o pid=,ppid=,pgid=,command=` after `stillMatches` succeeds, then sends `SIGTERM` children first. After the grace, `killTree` SIGKILLs processes `ps` still shows in that group. If the recorded pid still runs its command, the group is the original one. If that pid is gone, or is a zombie waiting to be collected (`ps -o stat=` starts with `Z`), a live process whose group id is still that pid belongs to the run, because the group id cannot be taken by a new process while a member remains. Before each of those SIGKILLs, `ps -o pgid=,command= -p <pid>` must still show that group id. A member from the `termTree` listing is signalled only when its command is unchanged. Every signal uses a positive pid. A descendant that called `setsid` or `setpgid` and left the group is not reaped.

## The worktree is kept

Nothing removes the worktree. After a kill, `runs.status` is `killed`, the worktree folder still exists, and `transition` accepts the move from `killed` back to the phase the run left (see [Run state](/reference/run-state)). [`factory resume`](/reference/resume) uses this after building: it stops any process rows that are still open (the same `termTree` then `killTree` walk, without forcing `killed`), then moves the run back to that phase. A kill in `preflight`, `routing`, `planning` or `awaiting_approval` sets `next_command` to `factory abandon <ticket>`; plan again after that, or use `factory plan <ticket> --replace`.

## Second kill

`killRun` on a run that is already `killed` signals only what is still alive. With no live matching process it changes nothing and writes no second `killed` event, so `factory kill FE-123` can be repeated safely. That second call does not backfill a `running` step that the first call left open.

## Not covered

A run that is stopped for another reason (for example `needs_human`) or final is refused with `illegal_transition` before anything is signalled. Stale runs are still only marked `interrupted` by `markStaleRuns`, without signals. A step that times out is still stopped by its own timeout, not through `factory kill`. A descendant that called `setsid` or `setpgid` and left the process group is not reaped.
