---
title: Worktrees (FAC-17)
description: The per-run worktree in the cache folder - location, linked and standalone modes, what stays untouched in the work repo, the two-run limit, install, events and errors.
---

# Worktrees (FAC-17)

Each run builds in its own checkout of the work repo, made from a pinned commit. The code is `src/worktree/`. It is a library: there is no `factory` command for it yet. The run state machine (a later ticket) calls it.

| Function | What it does |
| --- | --- |
| `worktreePath(env, repo, ticket, runId)` | Pure: returns `<worktrees root>/<repo>/<ticket>/<runId>`. Creates nothing. `openWorktree` and `createWorktree` call it. |
| `assertCanStart({ reader, runId, allowedPaths? })` | Refuses a third building run and allowed paths that overlap those of a building run of the same repo. Reads the event log only. |
| `claimPaths(run, allowedPaths, phase, options?)` | The same check, the `paths_claimed` event and the move to `phase`, in one transaction. |
| `createWorktree({ env, deps, log, reader, runId, repo, ticket, repoPath, baseCommit, allowedPaths?, mode?, path? })` | Creates the worktree and appends `worktree_created`. This is the only place that builds the path. |
| `recordedWorktree(reader, runId)` | The path on the run's latest `worktree_created`, or none when a later `worktree_removed` names that same path. |
| `requireRecordedWorktree(reader, runId, ticket)` | That path, or `worktree_missing`. Does not invent a folder. |
| `installWorktree({ env, deps, log, reader, runId, repoPath, path, run })` | Runs the repo's `install` command once in the worktree. `run` is an injected command runner. |
| `worktreeDiff`, `worktreeChangedPaths`, `worktreeTree` (`src/worktree/diff.ts`) | Read everything in the worktree through a scratch index of their own in `tempDir`, so two runs never share one. |
| `removeWorktree({ env, deps, log, runId, repoPath, path })` | Deletes the worktree and appends `worktree_removed`. |

## Location

`<worktrees root>/<repo>/<ticket>/<run-id>/`, for example `worktrees/example-frontend/FE-123/run_0001/` under the cache folder. The root comes from `resolveFactoryPaths` (see [Configuration](/reference/configuration)): `~/.cache/factory/worktrees` by default, or `$FACTORY_HOME/cache/worktrees` when `FACTORY_HOME` is set. D-39 is that cache root. It does not fix the folder to the ticket alone.

`openWorktree` and `createWorktree` build this path, through `worktreePath`. `resume`, `kill`, `abandon`, `revise`, `outcome`, the build step and the plan step after create read the path recorded on that run's `worktree_created` event (`src/worktree/recorded.ts`). A later `worktree_removed` for the same path drops it. A run created before this layout keeps the path already on its event, including `<worktrees root>/<repo>/<ticket>/`. A new run never reuses, replaces or removes an ended run's folder. `factory clean` removes it when the worktree is eligible.

- `repo`, `ticket` and `runId` are slugs, the same rule as the [run folder](/reference/run-folder): `^[A-Za-z0-9._-]+$`, not `.` or `..`. A slash or `..` is refused as `worktree_invalid`.
- A path at or inside `<HOME>/Documents`, `<HOME>/Desktop` or `<HOME>/Downloads` is refused as `protected_folder`. This covers the computed path and a `path` the caller passes.
- `createWorktree` checks, in this order: slugs, protected folder, `.git` in `repoPath`, the base commit, that the destination does not exist, then the config. An existing destination is never overwritten or deleted so a new run can take it.
- On any failure after the destination is touched, it is deleted again.

## Modes

| Mode | Command | Result |
| --- | --- | --- |
| `linked` (default) | `git worktree add --detach <path> <baseCommit>` | A git worktree with a detached HEAD at the pinned commit. |
| `standalone` | `git clone --no-checkout <repoPath> <path>`, then `git checkout --detach <baseCommit>` | A local clone with no link back except `remote.origin.url`. |

The mode is the `mode` argument when given, else the optional config key `worktree.mode` (`linked` or `standalone`, global file or per repo, see [Factory config](/reference/factory-config)), else `linked`. Which mode OpenCode needs is the open D-39 question. This ticket does not settle it, and no default was chosen from a live run.

## The work repo stays untouched (NFR-1, NFR-2)

After `createWorktree` and again after `removeWorktree`, the work-repo checkout has the same working tree, index and branches. Both modes use a detached HEAD, so no `factory/<ticket>` branch is created in the work repo. The publishable branch is `factory/<ticket>-<run-id>`, the whole run id, pushed when the draft pull request opens. While a linked worktree exists, git keeps its bookkeeping under the work repo's `.git/worktrees/`; `removeWorktree` uses `git worktree remove`, so that is gone afterwards. The factory writes no file into the work repo.

`removeWorktree` refuses a path that is not an existing worktree, a folder that is not a clone of `repoPath`, and `repoPath` itself.

## Concurrency (ADR-007)

A run holds files only while it can change them: in `reproducing`, `building`, `gating`, `verifying`, `reviewing` and `opening_pr`. A run in one of those phases is a building run. Planning changes no file, so `factory plan` is never refused because of another run.

```mermaid
stateDiagram-v2
  state "planning, awaiting_approval" as Free
  state "reproducing to opening_pr" as Holds
  state "needs_human, budget, timeout, killed" as Stopped
  [*] --> Free
  Free --> Holds: factory run, claimPaths
  Holds --> Stopped: stop
  Stopped --> Holds: factory resume, claimPaths
  Holds --> [*]: passed
```

Only `reproducing` to `opening_pr` holds files. Both ways in go through `claimPaths` in `src/worktree/start.ts`.

- At most two runs build at once, over all repos. A third is refused as `worktree_busy`. There is no queue.
- Two building runs of the same repo must have `allowed_paths` globs that cannot overlap. Overlap is refused as `worktree_overlap`, and the refusal names the other run. Runs of different repos are not compared.
- `claimPaths` checks both rules, appends `paths_claimed` with the `allowed_paths` of the approved plan and changes the status, in one database transaction. Two commands cannot both pass.
- `factory run` also checks before the install, and `factory resume` before it stops or writes anything, so an ordinary refusal comes first and changes nothing.
- A stopped run holds nothing. Another ticket may use its files, and its resume is refused while that ticket builds. When the other ticket has finished, the resume goes on from its own base commit, so the two pull requests can conflict.
- A run whose factory process died is still in its phase. It holds its files until it is resumed, killed or abandoned.
- The paths of a building run come from its latest `paths_claimed` event. A missing or empty list means every path of its repo.
- A refinement (flow C) and a review (flow F) change no file of the repo, so they neither count nor are checked.
- The overlap rule is conservative. Only the literal prefix of a glob counts: the whole path segments before the first segment with `*`, `?`, `[` or `{`. Two globs overlap unless those prefixes differ at some segment. `src/a/**` and `src/b/**` are disjoint, and so are `src/a/**` and `src/ab/**`. `src/**` and `src/a/**` overlap, and so do `src/a*/x` and `src/a/**`. A glob that starts with a wildcard (`**/*.ts`, `*.md`) overlaps everything.
- The `runs_one_active` index is a separate rule, one open run per ticket. It excludes `passed`, `approved`, `refused`, `breach` and `abandoned`.

## Install (NFR-46)

`installWorktree` runs the merged config's `install` string with cwd at the worktree root. It is separate from `createWorktree` so a run can create the worktree at start and install after the plan is approved.

- The command goes through `run`, a `(command, { cwd }) => Promise<{ exitCode }>` the caller supplies. The module has no default runner and never runs `npm ci` itself. `factory run` calls it once, after `assertCanStart`, with `runShellCommand` in production.
- A `worktree_install` event records `started_at` and `ended_at` from `Deps`, so the time can count toward the run's wall-clock cap later. Its `status` is `ok` or `failed`, and its payload is `{ path, exit_code }`. A runner that throws is recorded as `failed` too.
- A second install on the same worktree for the same run is refused once one has succeeded. A failed install may be retried.

## Events and report

| Event | Payload |
| --- | --- |
| `worktree_created` | `path`, `base_commit` (the full id), `mode`, `allowed_paths` (`[]` when none were given) |
| `paths_claimed` | `allowed_paths`: what the run holds from this build or resume on |
| `worktree_install` | `path`, `exit_code`; `status` `ok` or `failed`; `started_at` and `ended_at` |
| `worktree_removed` | `path`, `mode` |

The payloads go through the event log's redaction. The worktree path and base commit appear in `report.md` by passing the path to `writeReport` (see [Run folder](/reference/run-folder)); there is no second report format.

## Errors

Each is a `FactoryError` with `where` and `next`, exit code 2.

| Code | When |
| --- | --- |
| `worktree_invalid` | A `repo`, `ticket` or run id that is not a slug; a relative `path`; a repo without `.git`; a base commit that does not exist; a destination that already exists; `removeWorktree` or `installWorktree` on a path that is not an existing worktree. |
| `worktree_missing` | The run has no recorded worktree, or resume found the recorded folder gone. Nothing is created. |
| `protected_folder` | A worktree path inside `<HOME>/Documents`, `<HOME>/Desktop` or `<HOME>/Downloads`. |
| `worktree_create_failed` | git failed to create the worktree or clone. The destination is deleted. |
| `worktree_remove_failed` | git failed to remove the worktree, or the folder is not a clone of `repoPath`. |
| `worktree_busy` | Two other runs are already building. |
| `worktree_overlap` | The allowed paths may overlap those of a building run of the same repo. |
| `worktree_already_installed` | The install already succeeded in this worktree for this run. |
| `worktree_install_failed` | The install command exited with a non-zero code. |

## Clean

[`factory clean`](/reference/clean) removes a run's worktree through `removeWorktree` when the pull request merged, the latest outcome is `abandoned`, or the status is `breach` or `refused` with `ended_at`. There is no age wait. A linked worktree whose work-repo checkout is missing is skipped, never deleted by hand.

## Tests

They use real git on disposable repos under a temp home, and a fake command runner. They never touch the real factory home, cache folder or a real work-repo checkout.

Role write scopes are checked by a snapshot diff of the worktree; see [Write scope](/reference/write-scope).

## Not in this ticket

A factory command to create a worktree, the run state machine and marking a run `passed`, preflight (the git version floor), `WorkerRuntime`, cap enforcement, stale-pid marking, a live OpenCode run, creating the publishable branch in the work repo.
