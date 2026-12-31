---
title: Write scope (FAC-21)
description: Role write scopes enforced by a worktree snapshot diff - the snapshot, the ignore list, role defaults, the run-folder plan.md note, restore, breach, and what is deferred.
---

# Write scope (FAC-21)

A role may only change the worktree files it is allowed to. The factory checks this after every worker step by comparing two snapshots of the worktree. The code is `src/write-scope/`. It is a library: there is no new `factory` command. `runSteps` (see [Run state](/reference/run-state)) takes an optional `writeScope: { config, tempDir }` argument. Without it, steps run as before.

## Snapshot

`takeSnapshot({ env, cwd, snapshotIgnore, tempDir })` returns the id of a git tree of the worktree.

- It is built through a temporary index file (`GIT_INDEX_FILE`) in `tempDir`, with the existing `runGit` helper. The file is removed once the tree is written, so `tempDir` is empty again.
- It includes untracked files, and also files a `.gitignore` hides. Nothing is left out except what `snapshot_ignore` lists and `.DS_Store` at any depth. macOS writes that file by itself, so it is not an edit of the step. `NO_DS_STORE` in `src/worktree/git.ts` keeps it out of `evidence/diff.patch` and of the commit too.
- HEAD and the worktree's real index are not changed. Git runs only in the worktree under the cache folder.

## Ignore list

Paths matching a glob in the merged config's `snapshot_ignore` are not in the snapshot, so a change there never shows up in a diff. The merged list always starts with `**/node_modules/**`, which leaves out `node_modules` at any depth, then any other globs from the repo file. A repo cannot turn that builtin glob off. Add `dist/**` or similar when more build output should be left out.

## Diff

`diffSnapshots({ env, cwd, before, after })` compares two snapshot trees, not the worktree against HEAD. It returns `{ path, kind }` entries sorted by path, with `kind` `added`, `modified` or `deleted`. A delete, a file reverted to its earlier contents, and a content edit all appear.

## Role defaults

| Role | May change |
| --- | --- |
| `planner` | `plan.md` |
| `builder` | every worktree path, except `protected_globs` |
| `reviewer`, `filter`, `visionJudge`, `verifier`, `explorer` | nothing |

- A role with no entry (an unknown name) writes nothing.
- `role_write_globs` in the config is an optional override. A missing or empty entry keeps the default; a listed entry replaces the default as a whole.
- `protected_globs` win over the role's globs: a protected path is never allowed, with one exception on flow H.
- Flow H: a `package.json`, `package-lock.json`, `pnpm-lock.yaml` or `yarn.lock` that the plan's `allowed_paths` names by its full path, not by a glob, is writable even when `protected_globs` covers it. `validatePlan` accepts that entry. Every other protected path stays protected.
- `forbidden_globs` is not used here. `verifier` is a write-scope role, not a model slot, so it is not in `MODEL_ROLES`.

### Glob matching

A glob is matched against the whole worktree-relative path, with `/` separators. `*` matches inside one path segment, `?` is one character in a segment, and `**` crosses segments (`**/` also matches no segment). A glob ending in `/` means the whole folder. There are no `[...]` classes or `{a,b}` alternatives, and a glob without a `/` is not matched at any depth (`*.md` matches only top-level files). This is exact path matching, not the prefix overlap that `allowed_paths` uses for [worktrees](/reference/worktrees).

A glob that starts with `/`, contains `\`, has an empty segment (`src//a.ts`), or has a segment that is `.` or `..` (a leading `./` is a `.` segment) is refused and not rewritten. One trailing `/` is still the folder form (`docs/`). `[...]` and `{...}` stay literal text. Config load checks `protected_globs`, `role_write_globs` and `risk_tiers`. `validatePlan` checks `allowed_paths` and `deny_paths`. `snapshot_ignore`, `forbidden_globs`, `timing_sensitive_globs` and `pr_labels` are not checked. `snapshot_ignore` is a git pathspec.

## The run-folder `plan.md`

The official `plan.md` lives in `runs/<runId>/` under the [run folder](/reference/run-folder), outside the worktree. The snapshot never sees it, and the factory does not scan the run folder. The `planner` default `plan.md` covers a file of that name at the top of the worktree. A planner that changes any other worktree file is a breach. After a clean planner step, the plan entry (`runPlan`, see [Run state](/reference/run-state)) copies worktree `plan.md` into the run folder and removes the worktree file. The guard still allows only that worktree path.

## Check after a step

`runSteps` snapshots the worktree before each worker attempt and again after it returns or throws, then:

1. Diffs the two trees and gives each changed path a check row: the item is the path, `ok` is whether the role may change it.
2. Restores every violated path from the pre-step snapshot: contents are put back, added files are removed, deleted files are written again. Allowed changes of the same step stay. HEAD and the real index do not change. A link that the step put in the place of a folder is not followed, so nothing outside the worktree is deleted.
3. Appends one `write_scope` event with its check rows (gate `write_scope`). A clean step logs the event too, with all rows `ok` (or none), and restores nothing. On a breach, `rejected_tree` in the payload is the git tree from before the restore, so `git show <rejected_tree>:<path>` in the worktree still prints an edit that was put back.

When the worker throws and changed nothing forbidden, the same error goes on and the run stops as `needs_human`. When it did, the step is a breach.

A step with a retry after malformed output is checked once per attempt. A step that is skipped because it is already checkpointed as done is not started, so it is not checked.

## A step that never ended

Before the worker starts, the guard saves the snapshot id, the step and the write scope of that attempt in `runs/<runId>/write-scope.json`. It removes the file after the check. When the factory process dies in between, the file stays, and `stopOnInterruptedBreach` in `src/run/interrupted-step.ts` finds it on the next `factory resume` (also `--changes` on flow C).

```mermaid
flowchart TD
  mark["guard: snapshot, write-scope.json"] --> work["worker runs"]
  work -->|"returns or throws"| check["checkAfter: diff, restore, write_scope event"]
  check --> gone["write-scope.json removed"]
  work -->|"factory process dies"| resume["factory resume: stopRunProcesses"]
  resume --> late["checkInterrupted reads write-scope.json"]
  late --> check2["the same checkAfter"]
  check2 -->|"forbidden edit"| breach["run ends as breach"]
  check2 -->|"clean"| go["the run goes on"]
```

The late check uses the saved scope, not today's config, because `write_tests`, `build` and a review each have their own. It runs after leftover processes are stopped and before the run changes phase. A breach that was logged by a process that died, or was killed, before it could save the status also ends the run here. A record that cannot be read is refused as `write_scope_record_invalid`, and a snapshot that git no longer has fails as `write_scope_git_failed`; the run stays stopped in both cases.

The check cannot tell who made an edit. A protected file that you change by hand between the crash and the resume is put back too, and the run ends as `breach`. The error names the git tree that still has your text.

## Breach

When a path is out of scope, the step is recorded as `failed` with `exit_reason` `breach`, whatever the worker reported. The run moves to `breach` through `transition` and `runSteps` returns. `breach` is not resumable, and the process exit code for it is 3. The message names the paths, for example `The write_tests step for FE-123 stopped as breach. It changed src/app.ts.` A verifier step that changes nothing does not cause a breach.

A run with `--evidence` also protects `package.json`, `package-lock.json`, `pnpm-lock.yaml` and `yarn.lock` at any depth, from the plan to the last fix. A replay that adds a package is a breach.

## Frozen acceptance tests

`runBuild` calls `runSteps` twice when the plan has a `test` check. The first step is `write_tests`, role `builder`. Its builder write globs are the test paths from the plan and replace the builder default. `runSteps` and this directory are unchanged.

Those paths are then appended to `protected_globs` for the build step. A path with no glob character matches only itself. An edit or a delete is a breach and is restored.

`runs/<runId>/frozen-tests.json` stores each sha256. `openFrozenTests(run)` in `src/run/frozen-tests-handle.ts` owns the read, write, hash, and per-run check. `isFrozen()` is true only when this run logged `frozen_tests`. An earlier run's file is in that earlier run's folder, so `paths()` and `hashes()` return `[]` until this run freezes. `runFrozenTests` still runs `write_tests`, then adds the files that are not in the record yet. A recorded file is not hashed again, unless `factory resume --from write_tests` (or `--from building`) asked for the step again: `thaw()` then drops every entry except the reproduction test before the step starts, and the files it leaves are frozen as on a first pass. On flow E, `runReproducing` freezes the reproduction test first, with `kind: repro`. `runFrozenTests` leaves that file out, and skips `write_tests` when no other file is mapped. `runBuild`, `continueRun`, and `runVerifying` ask the same handle. The files stay visible in the worktree.

```mermaid
flowchart TD
  red["runReproducing, flow E"] -->|confirmed| repro["freezeRepro: kind repro"]
  repro --> start["runFrozenTests"]
  start -->|"rerun asked for"| thaw["thaw: keep only kind repro"]
  thaw --> step
  start -->|"else"| step["runSteps write_tests, without the repro file"]
  step --> gate{"every mapped file in this run's record?"}
  gate -->|yes| keep["paths from frozen-tests.json"]
  gate -->|no| hash["freeze: hash the new files, write frozen-tests.json, append frozen_tests"]
```

A new run takes the hash branch when an earlier run left the file. Resume of the run that already logged `frozen_tests` takes the read branch, unless the person asked for `write_tests` again.

A test file that is not a regular file stops the run `needs_human` (`frozen_test_missing`). An unusable file is refused earlier by `validatePlan`. That stop does not name `factory resume`. A plan with only `manual` checks skips the step, and so does every flow H run: its mapped tests are already in the repo, so nothing is written or frozen. `factory resume` re-enters `runBuild`, skips a done `write_tests` step, and, when this run already logged `frozen_tests`, keeps the frozen file. A resume from `gating` or later asks `paths()` for the protected set, so a leftover file from an earlier run is not protected. A fix step after a failed gate uses this same protected set. A verifier round uses role verifier, which may change nothing. A review step uses role reviewer, which may change nothing.

With several plan parts, `write_tests` runs once per part, as `p2-write_tests`, and may write only the test files of that part. The files are added to `frozen-tests.json`. The tests of a later part do not exist yet, and those of an earlier part stay frozen: a builder that changes one ends the run as `breach`. `--from write_tests` writes again only the tests of the current part.

## Tests

Every scenario uses the fake worker in a worktree created by the worktree helpers under the cache folder of a temp factory home. No real CLI is started.

## Deferred

CLI permission flags for write tools (a read-only mode for real reviewer and verifier adapters), the plan-conformance verifier and `forbidden_globs`, cap accounting, `factory kill`, `resume` and `status`, and the breach runbook scenario at the L3/L4 layers. The run folder is not snapshotted.
