---
title: factory clean (FAC-27)
description: What factory clean removes and keeps - eligible worktrees after a merge, an abandon, or the end of a breach or refused run - and the disk use per area with its 10 GiB soft warning.
---

# factory clean (FAC-27)

`factory clean [--json]` removes eligible worktrees for every run in the [event log](/reference/event-log) and prints what it removed and the disk use per area. The cleanup is a library (`applyClean` in `src/retention/clean.ts`); the command is a thin wrapper in `src/cli/clean.ts`. There is no background scheduler and no age wait: a worktree is eligible as soon as the merge, the abandon, or the `breach` / `refused` end is recorded. Run folders stay.

`clean` skips the git check and needs no checkout. It starts no worker CLI, calls no preflight, `killRun` or `resumeRun`, and deletes no event row.

## What goes

| What | When | How |
| --- | --- | --- |
| The run's worktree under the cache folder ([Worktrees](/reference/worktrees)) | Every pull request of the run merged, the run's latest outcome was recorded as `abandoned`, or the stored status is `breach` or `refused` and `ended_at` is set | `removeWorktree`, which also records `worktree_removed` |

### What stays

Every run folder, including `runs/<runId>/`, leftover ticket-level files, `factory.db` and every event row. The [saved login](/reference/ports#login-window) of a repo stays too. The worktree of a `needs_human` run that [waits for a login](/reference/kill#a-run-that-waits-for-a-login) stays under its dev server, also when its outcome was recorded as `abandoned`: clean skips it and names `factory kill`. The work-repo checkout is never changed, apart from the git worktree metadata that `removeWorktree` clears.

## Where eligibility comes from

Only timestamps in the event log or from the code host. A file's modification time is never read, so copying or touching a file cannot make a run look eligible or not.

- **Worktree, merge:** the pull request number is `payload.number` of the run's latest `draft_pr` event. A run with several plan parts has [one per part](/reference/review#a-stack-with-one-draft-per-plan-part-fac-330): each part must have one, and all of them must be merged. `clean` asks `CodeHost.fetchPullRequest(repo, number)` for `mergedAt`. The repository is the worktree's origin (`host/owner/name`) when it has one, and the bare repo name when it does not. A missing number, a failed fetch, or a `mergedAt` that is absent, null, or not a parseable time leaves the worktree. A failed fetch is listed as skipped, with a next action. Each merge time is saved as a `pr_merged` event, also when another pull request of the run is still open. A saved one is not asked for again. The [inspector](/reference/inspect#next-action-box) reads it from there, and makes no call to the code host itself. A run whose worktree is already gone is not asked about, so its merge is never saved.
- **Worktree, abandon:** the run's latest row in `outcomes`, and only when that latest outcome is `abandoned`. A later `accepted` or `rejected` cancels it. The row is written by `factory outcome` or `factory abandon`. Other stop statuses (`killed`, `budget`, `timeout`, `config_drift`) are not an abandon until that row exists.
- **Worktree, breach or refused:** `runs.ended_at` when the stored status is `breach` or `refused`. A null `ended_at` is not eligible. `killed` and `budget` are unchanged: they stay until a merge or an abandon.

A run with none of these is never cleaned. A run that is merged and has no `draft_pr` event is in that case, because the pull request number is not stored anywhere else.

The default code host is `createGhCodeHost` ([Ports](/reference/ports#code-host)): one `gh pr view` for the merge time. If `gh` is missing, not signed in, or the read fails, that worktree is listed as skipped and its file modification time is still not used. A pull request that is not merged (`mergedAt` null) is left in place without a skip line. A bare repo name is refused before `gh` starts, which is what happens when the worktree has no GitHub origin. Tests inject a scripted `CodeHost`, or a scripted runner into the gh adapter, so `npm test` does not start `gh`. `factory clean` calls `fetchPullRequest`. When it removes a worktree whose origin is a code-host URL and the run has a `draft_pr`, it also deletes that run's branch `factory/<ticket>-<run-id>` (the whole run id), or its `-part-<n>` branches, and no other branch. A failed delete is skipped and the worktree is still removed. It does not open a pull request.

## Limits and care

- Every run is walked, oldest first (`started_at`, then `rowid`), each against its own latest outcome and the latest `draft_pr` of each plan part. The same `started_at` still has an order: the higher `rowid` is newer. (FAC-36) A shared path is left when a newer run still needs it.
- A worktree is shared when two runs still have the same recorded path: the latest `worktree_created` path, unless a later `worktree_removed` names that path. The paths match when `resolveComparablePath` says they are the same folder, which is how a removal event is matched to the create event. The worktree is still needed when that run is in a phase, or the merge, abandon, breach or refused rule has not fired. A failed merge-time read counts as not fired. A newer run with no `worktree_created` does not share the path, so the older worktree can still go.
- A recorded path that sits strictly inside another run's path is a nested worktree. While that child's `.git` is still there, `clean` leaves the parent and writes no skip line. The child can go in the same pass when it is eligible. The parent goes on a later `factory clean`.
- A run in a phase keeps its own worktree. A stopped run (`killed`, `interrupted`, `budget`, and the other statuses outside the phases) does not, unless it still needs the worktree for resume. Keeping a path, whether the run is in a phase or a newer run still needs it, writes no skip line and no `worktree_removed` event.
- When no newer run needs the path, two runs that are both eligible, and neither in a phase, still lose a shared path once: the older run removes it and the newer run finds it already gone.
- A linked worktree is removed only through `git worktree remove` in the work-repo checkout it came from, found from the worktree's own `.git` file. When that checkout is missing, the worktree is skipped with a next action. It is never deleted by hand.
- A standalone clone is removed through the standalone path of `removeWorktree`, which checks that it is a clone of the work repo.
- Worktrees outside the cache worktrees folder are skipped.
- A second `clean` that finds nothing to do removes nothing and adds no event.

## Output

Text: the removed worktrees, the skipped ones with the reason and a `Next:` line, then the disk line. `Nothing to clean.` comes first when nothing was removed.

With `--json`, the [envelope](/reference/cli#json) carries `data`:

```json
{
  "schema_version": 1,
  "worktrees_removed": [{ "run_id": "run-123", "path": "/tmp/factory/cache/worktrees/example-frontend/FE-123/run-123" }],
  "worktrees_skipped": [],
  "disk": { "worktrees": 4096, "runs": 2048, "db": 53248, "total": 59392 }
}
```

When `factory.db` does not exist, the result is empty, the exit code is 0, and nothing is created.

## Disk use

`factory clean` and [`factory status`](/reference/status) report bytes for three areas: `worktrees` (the cache `worktrees/` folder), `runs` (the runs folder) and `db` (`factory.db` with its `-wal` and `-shm` files). `total` is the whole factory home plus the cache folder when it lies outside the home, so it also counts the config, repos and sandbox. Sizes are the sum of file sizes. A symlink counts as the link and is never followed out of the roots. `clean` measures after it has removed things.

When the total is above 10 GiB (`10 * 1024^3` bytes), the text adds a `Warning:` line and `disk.warning` is set. It is only a warning: the exit code stays 0 and nothing is refused. `status` only measures; it deletes nothing.

## Not covered

A scheduler (launchd or cron), `factory outcome`, opening or pushing draft pull requests (the gh adapter refuses writes), deleting event rows, deleting run folders, and any age taken from file times.
