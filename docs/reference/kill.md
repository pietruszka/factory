---
title: factory kill
description: What factory kill does - the polite stop, the escalation, a run that waits for a login, recycled pids, the kept worktree, and what resume means for a killed run.
---

# factory kill

`factory kill <ticket>` stops the run of a ticket in the current checkout. The code is `killRun` in `src/kill/kill-run.ts` and the command in `src/cli/kill.ts`. The command is a thin wrapper: it finds the run and calls `killRun` with that `Run`. See [The factory command](/reference/cli#factory-kill-ticket) for the arguments, output and error codes.

## What `killRun` does

1. Moves the run to `killed` with `transition`. This comes first, so the command that works on the run sees the kill before its worker or gate dies. See [What the running command does](#what-the-running-command-does).
2. Reads the run's `processes` rows that have no `ended_at`: the worker of a step, a running gate or reproduction command, the dev server of the mockup check, and the dev server and Chrome of the explorer or of a login.
3. Calls `Spawner.termTree(pid, startTime)` on each. This sends `SIGTERM`, children first, and only when [`ProcessTable.stillMatches`](/reference/ports#spawner-and-processtable) says the pid is still the recorded process.
4. Waits up to the grace for those trees to exit. The grace is 10 seconds by default (the FR-31 estimate, not a minimum). It looks again every 50 ms with `Deps.sleep`, so a tree that is already gone ends the wait at once. The dead pid is not signalled again. Step 5 still runs for that row.
5. Calls `Spawner.killTree(pid, startTime)` (`SIGKILL`) on every row whose `termTree` returned `killed`. A recorded pid that is still the same process is signalled children first, then the parent, and so is any other process still in that pid's process group. A recorded pid that is already gone stays null in the `killed` event's `kill` field. `killTree` still SIGKILLs processes whose process group is that pid, which reaps a descendant reparented during the polite stop.
6. `stopRunProcesses` sets `ended_at` on those process rows, then removes the [Chrome profiles](#chrome-profiles) of the run. When `killRun` is about to append a `killed` event, it first sets every `steps` row of this run whose status is `running` to `failed`, `exit_reason` `killed`, and `ended_at` now. A `done`, `failed`, or `pending` row is left as it is. Then it appends the `killed` event whose payload lists each pid with the `termTree` and `killTree` results. The step update and the event are two writes, not one transaction.

```mermaid
flowchart TD
  Cli["cli/kill.ts"] --> Kill["killRun"]
  Kill --> Tr["transition to killed"]
  Tr --> Stop["stopRunProcesses"]
  Stop --> Term["Spawner.termTree"]
  Term --> Tree["Spawner.killTree"]
  Tree --> End["endProcess"]
  End --> Prof["removeChromeProfile"]
  Prof --> Ev["killed event"]
```

The diagram shows `killRun` taking the `Run` from the command, moving it to `killed`, reaping through `stopRunProcesses`, ending the process rows, removing the Chrome profiles, then writing the event.

`killRun` takes a `Run` and an optional `graceMs`, so tests use a short wait on a fake clock instead of 10 seconds. It never calls `process.kill`; the spawner does.

## A run that waits for a login

A `needs_human` run with open `processes` rows has left a dev server and a [login window](/reference/resume#a-login) running. `factory kill` stops both the same way and removes the profile. The run stays `needs_human`, no `killed` event is written, and `next_command` is `factory resume <ticket>`. A `needs_human` run without open rows is refused as `illegal_transition`, so a second kill is too.

## Chrome profiles

A Chrome profile holds cookies. Every one of a run is under `<cacheRoot>/chrome/<runId>/`, so `stopRunProcesses` finds them without a process row, also after a crash or a `kill -9`. `factory kill`, `factory abandon` and `factory resume` all call it. Only the folder of that run is removed, and a link in it is not followed.

A folder that cannot be removed does not stop the command. `factory kill` and `factory abandon` then name it, and you delete it by hand. `factory resume` does not name it.

## What the running command does

`factory abandon` also sets its status before it stops the processes, and the command that was working on the run then ends as `run_killed` in the same way.

`killed` is final for the command that was working on the run. Only `factory resume` (`transition` with `resume: true`) and `factory abandon` leave it. Any other move throws `run_killed` (exit 1).

- `runSteps` ends as `killed` when the stored status is `killed` after a step, and starts no further step. A step that fails because of the kill is recorded with `exit_reason` `killed`.
- A gate or reproduction command is not started on a killed run. The result of one that the kill stopped is dropped: no `gate` event says it failed.
- `runOpeningPr` checks again before the commit, before the push and before the draft pull request. A kill during one of those three does not undo it.
- `appendProcess` refuses a process that starts at the moment of the kill, and its starter stops that process.

## Ctrl-C

`killChildrenOnSignal` in `src/cli/stop-signals.ts` handles `SIGINT`, `SIGTERM` and `SIGHUP` in the CLI entry. It sends `SIGKILL` to the process group of every worker, gate, dev server and Chrome this command started, background ones too, then exits with 130, 143 or 129. It does not change the run: the status stays a phase, as after a crash, and [`factory resume`](/reference/resume#crash-recovery) continues it.

## Recycled pids

When the recorded pid is now another process, which its start time shows, `termTree` and `killTree` return `pid_reused` and send no signal. The run still moves to `killed` and its process rows are ended.

## Orphans

`spawn` starts the worker detached, as the gate runner does with a gate, so its pid is the process group id. A child it starts stays in that group after the worker exits and the child is reparented. `termTree` records the group with `ps -A -o pid=,ppid=,pgid=,command=` after `stillMatches` succeeds, then sends `SIGTERM` children first. After the grace, `killTree` SIGKILLs processes `ps` still shows in that group. If the recorded pid is still the same process, the group is the original one. If that pid is gone, or is a zombie waiting to be collected (`ps -o stat=` starts with `Z`), a live process whose group id is still that pid belongs to the run, because the group id cannot be taken by a new process while a member remains. Before each of those SIGKILLs, `ps -o pgid=,command= -p <pid>` must still show that group id. A member from the `termTree` listing is signalled only when its command is unchanged. Every signal uses a positive pid. A descendant that called `setsid` or `setpgid` and left the group is not reaped.

## The worktree is kept

Nothing removes the worktree. After a kill, `runs.status` is `killed`, the worktree folder still exists, and `transition` with `resume: true` accepts the move from `killed` back to the phase the run left (see [Run state](/reference/run-state)). [`factory resume`](/reference/resume) uses this after building: it stops any process rows that are still open (the same `termTree` then `killTree` walk, without forcing `killed`), then moves the run back to that phase. A kill in `preflight`, `routing`, `planning` or `awaiting_approval` sets `next_command` to `factory abandon <ticket>`; plan again after that, or use `factory plan <ticket> --replace`.

## Second kill

`killRun` on a run that is already `killed` signals only what is still alive. With no live matching process it changes nothing and writes no second `killed` event, so `factory kill FE-123` can be repeated safely. That second call does not backfill a `running` step that the first call left open.

## Not covered

A run that is stopped for another reason (for example `budget`, or `needs_human` without open process rows) or final is refused with `illegal_transition` before anything is signalled. A step that times out is still stopped by its own timeout, not through `factory kill`. A descendant that called `setsid` or `setpgid` and left the process group is not reaped. `install`, `git` and `gh` commands have no process row and are not signalled; the run stops when they return.
