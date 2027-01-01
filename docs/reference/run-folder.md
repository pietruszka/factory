---
title: Run folder (FAC-16)
description: The per-run folder under the factory home - location, slug rules, layout, report.md outline, required artifacts per flow, redaction, permissions and errors.
---

# Run folder (FAC-16)

Each run gets one folder for its plan, evidence, saved prompts and report. The code is `src/run-folder/`. It is a library: there is no `factory` command for it yet. The run state machine in `src/run-state/` calls it.

## Location

`<factory home>/runs/<repo>/<ticket>/`, for example `runs/example-frontend/FE-123/`. A review run is keyed by its PR URL, and its folder is `pr-<n>`. It also holds `runs/<runId>/pull_request.json`. The factory home is `~/.factory`, or `$FACTORY_HOME` when that is set; the code takes it from `resolveFactoryPaths` (see [Configuration](/reference/configuration)).

- The folder is never under the cache root and never inside a work-repo checkout. `createRunFolder` takes an optional `workRepoPath` and refuses when the run folder would be inside it.
- `repo`, `ticket` and a prompt `step` are slugs: non-empty, matching `^[A-Za-z0-9._-]+$`, and not `.` or `..`. A slash, `~`, a space or an absolute path is refused.
- `runFolderPath(env, repo, ticket)` is pure: it returns the path and creates nothing.

The worktree a run builds in is a separate folder under the cache root; see [Worktrees](/reference/worktrees).

The run state machine that decides when a run may end as `passed` is described in [Run state](/reference/run-state).

## Layout

`createRunFolder({ env, repo, ticket, workRepoPath? })` creates, and returns the path of:

```text
runs/<repo>/<ticket>/
  verify/
  runs/<runId>/
    plan.md
    plan.approved
    ticket.json
    report.md
    review.md
    review.json
    grill.json
    decisions.md
    refined-acs.md
    questions.md
    mockup.figcraft
    mockup/
    frozen-tests.json
    write-scope.json
    owner.json
    context/
      pack.json
    evidence/
      diff.patch
      gates/
      repro/
      screenshots/
    prompts/
    conversations/
    verify/
      ui-<step>.png
    explore/
      steps.json
      trace.zip
      video.webm
      attempt-<n>/
```

`createRunFolder` creates the ticket folder and `verify/`. `openRunFolder(env, { repo, ticket }).run(runId)` returns the per-run handle. `.create()` makes `runs/<runId>/` with `context/` and `evidence/gates/`. `runId` is a slug. A leftover ticket-root `plan.md`, `plan.approved`, `ticket.json`, `context/`, `evidence/`, `review.md`, `report.md` or `frozen-tests.json` is ignored.

The writers add these files:

| Function | Writes |
| --- | --- |
| `savePrompt({ env, repo, ticket, runId, step, prompt, extraSecrets? })` | `runs/<runId>/prompts/<step>.md` |
| `runExploring` (`src/run/exploring.ts`), through `savePrompt` | `runs/<runId>/prompts/explore-1-round-<n>.md`, one for each model call, and `explore-1-<attempt>-round-<n>.md` for a later attempt. `explore-1.md` only names these files |
| `openConversation({ env, repo, ticket, runId, step, deps })` | `runs/<runId>/conversations/<step>.ndjson` |
| `openScreenshots({ env, repo, ticket, runId, step, deps })` | `runs/<runId>/evidence/screenshots/<step>/<nn>.png` and `index.ndjson`, from an inline PNG or a temp inbox |
| `openStepArtifacts({ env, repo, ticket, runId }, stepId, attempt)` | reads, and does not write. Stem, `runs/<runId>/prompts/<stem>.md`, `runs/<runId>/conversations/<stem>.ndjson`, and the screenshot directory for that attempt |
| `screenshotDir({ env, repo, ticket, runId, stem })` | reads, and does not write. Lives in `src/run-folder/step-artifacts.ts`. Always `runs/<runId>/evidence/screenshots/<stem>` |
| `writeEvidenceDiff({ env, repo, ticket, runId, diff })` | `runs/<runId>/evidence/diff.patch` |
| `runReproducing` (`src/run/reproducing.ts`) | `runs/<runId>/evidence/repro/attempt-<n>.txt`: the command, the exit code, the result, and the last 8000 characters of the redacted output |
| `greenRun` (`src/run/reproducing.ts`) | `runs/<runId>/evidence/repro/verify-<n>.txt`: the same, for the reproduction test on the changed code |
| `openBrowserSession` (`src/ports/browser-session.ts`), for the [explorer](/reference/review#the-explorer) | `runs/<runId>/explore/trace.zip`, and `video.webm` when Playwright's ffmpeg is installed. The folder is mode 0700 and the files 0600. A later attempt writes them to `explore/attempt-<n>/`, so the earlier ones stay |
| `runExploring` (`src/run/exploring.ts`) | `runs/<runId>/explore/steps.json`, redacted, mode 0600: `{ actions, verdicts, recordings, check }`, see [below](#explore-steps-json). Round 0 opens the start page. It is replaced as a whole after every round, so a crash loses at most one round, and [`factory resume`](/reference/resume#a-stop-in-the-explorer) goes on from its verdicts. A new check after another review, or with `--from explore`, starts it empty |
| `claimRun(run, processTable?)` (`src/run-state/claim.ts`) | `runs/<runId>/owner.json`, mode 0600: `{ pid, start_time }` |
| `writeReport({ env, log, runId, worktreePath })` | `runs/<runId>/report.md` |
| `intakeTicket({ env, repo, ticket, runId, source, evidence })` | `runs/<runId>/ticket.json`, and with evidence the redacted copy `runs/<runId>/evidence/input/<name>` |
| `writeContextPack({ env, repo, ticket, runId, fetched, ... })` | `runs/<runId>/context/pack.json` |

### `explore/steps.json` {#explore-steps-json}

The schema and its reader are in `src/run/explore-progress.ts`. A file of another shape, such as one written before these fields existed, counts as missing.

| Field | Holds |
| --- | --- |
| `actions[]` | `{ attempt, round, title, action, target, result, at_ms }`. `title` is what the model said that the block, or the actions outside a block, tries, such as `Open the delete confirmation`, redacted and at most 80 characters. It is missing when the model gave none and in round 0. `target` is the element behind the ref in `action`, as the page named it, such as `button "Delete"`. It is missing when the page gave no role or name for it, and when `action` names the element itself, such as `click button "Edit" (2)`. `at_ms` is the time from the start of the attempt's video to the start of the action, in whole milliseconds, also for a failed action. It is null when that attempt has no video |
| `verdicts[]` | `{ ac, verdict, note }`, the verdicts so far |
| `recordings[]` | One entry per attempt: `{ attempt, video, trace, video_started_at, no_video, failure }`. The paths are relative to `runs/<runId>/` and null when there is no file. `no_video` is `ffmpeg not installed`, `video not saved` or null. `failure` is the redacted reason of a failed attempt. The entry is saved when the browser opens and completed when it closes, so after a crash its files are null, and the next resume marks its video as not saved and clears its `at_ms` times. An attempt that ended before the browser opened has one too |
| `check` | The last command that ran the explorer: `{ limits: { rounds, minutes, usd }, model_calls, duration_ms, cost_usd, limit_hit, login_url }`. `cost_usd` is null when the calls reported nothing that can be priced. `limit_hit` is `rounds`, `minutes`, `usd` or null. `login_url` is the origin and path of the page that asked for a login. A resume starts it again; `--skip-explorer` leaves it as it was |

`openStepArtifacts` in `src/run-folder/step-artifacts.ts` is the owner of the attempt stem and those relative paths. `runSteps` asks it for the stem, then calls the leaf writers `savePrompt`, `openConversation` and `openScreenshots` with `run.runId`. Attempt 1 keeps the step id; a later attempt is `<step>-<attempt>`, so the files are `runs/<runId>/prompts/build.md`, `runs/<runId>/prompts/build-2.md`, `runs/<runId>/prompts/fix-1.md` and `runs/<runId>/prompts/review-1.md`. The earlier file is left as it was. An empty prompt writes nothing. `repo` and `ticket` come from the run row. See [Run state](/reference/run-state). `factory inspect` reads `runs/<runId>/prompts/<step>.md` for attempt 1 and `runs/<runId>/prompts/<step>-<attempt>.md` for a later attempt. It does not write those files. A leftover ticket-level `prompts/`, `conversations/` or `evidence/screenshots/` file is ignored. [`factory clean`](/reference/clean) leaves run folders. A missing artifact stays `missing` or `empty`.

```mermaid
flowchart TD
  runSteps["runSteps"] --> handle["openRunFolder.run(runId)"]
  handle --> writers["savePrompt / openConversation / openScreenshots"]
  writers --> perRun["runs/runId/prompts|conversations|evidence"]
  inspect["inspect step / conversation / screenshots"] --> artifacts["openStepArtifacts / screenshotDir"]
  artifacts --> perRun
  leftover["flat prompts|conversations|screenshots"] -.-> ignored["not read, not written"]
  clean["factory clean"] --> worktrees["eligible worktrees"]
```

Writers and inspect use only `runs/<runId>/…`. Flat leftovers are ignored. Clean removes eligible worktrees and leaves run folders.

For a `cursor-agent` or `opencode` step, `runSteps` also opens `runs/<runId>/conversations/<stem>.ndjson` with the same stem (`build`, `build-2`). The directory is created on the first append, mode `0700`, and is not one of `createRunFolder`'s directories. Each line is one JSON object ending in a newline, mode `0600`. A non-empty prompt is a `prompt` line (`path`, redacted `text`, `at`). Each complete stdout or stderr chunk is a `stdout` or `stderr` line. `onClose` flushes a tail that has no newline and writes an `exit` line (`code`, `signal`, `timed_out`, `stopped`, `at`). `at` is `deps.toIso(deps.now())`. Redaction is the same two layers as `savePrompt`, applied to each whole line. A secret split by a newline is not one match. The fake worker does not get a file. The inspector reads the file and does not rewrite it.

For a `cursor-agent` or `opencode` `build` step, `runSteps` also opens `runs/<runId>/evidence/screenshots/<stem>/` with that same stem. The directory is created on the first PNG, mode `0700`, and is not one of `createRunFolder`'s directories. Each file is `<nn>.png` (`01.png`, `02.png`, …), mode `0600`, written to `.NN.png.tmp` in that directory and renamed into place. `index.ndjson` in the same directory gets one line per file (`n`, `file`, `bytes`, `at`). `at` is `deps.toIso(deps.now())`. A step with no PNG leaves the directory absent. A later attempt writes `runs/<runId>/evidence/screenshots/build-2/` and leaves `build/` as it was. [`factory clean`](/reference/clean) leaves those files.

A `cursor-agent` build step also gets one prompt line and `FACTORY_SCREENSHOTS_DIR` on the child. The line names an absolute directory under the OS temp dir, mode `0700`, created when the attempt starts, and says factory copies that directory itself. `take_screenshot` `filePath` writes land there. Each complete stdout line, and the tap close, copies a PNG whose real path stays inside that directory into `<nn>.png` through the same temp-file rename. The inbox file stays until the attempt ends. A file already copied (same path, size, and mtime) is not read again. Identical PNG bytes, from the inbox or from inline base64, are stored once for the step. The temp directory is removed when the attempt ends, including when no PNG was saved. OpenCode does not get the prompt line or the env var. Its inline `image/png` data URL is still saved. A path outside the inbox is left where it is.

The pack holds the ticket, the numbered criteria, the gates, and the glob lists, and it holds no secrets. See [Plan contract](/reference/plan-contract).

`grill.json`, `decisions.md`, `refined-acs.md` and `questions.md` are written by [`factory refine`](/reference/cli#factory-refine-ticket) (flow C), mode 0600, and nowhere else. `grill.json` is the validated grill reply. The inspector and `factory plan` read it, and nothing reads the markdown back. `review.md` is written by the review step into `runs/<runId>/`. On flow F it is the [review draft](/reference/review-flow#the-draft), written in `drafting`, together with `review.json`, the data it was built from (mode 0600), which the inspector reads. The report still lists `review.md` when the file is present. `plan.md` is written by the stub pipeline, and `factory resume` adds a progress section to it (see below). `plan.approved` is written by `factory approve` and `factory dev-approve` through `RunFolder.run(runId).planApproved`. The writers need the per-run folder to exist; call `createRunFolder`, then `.run(runId).create()`.

`intakeTicket` fetches the ticket through a `TicketSource` and writes `ticket.json` (mode 0600) as `{ "ticket": <full Ticket>, "hash": { "algorithm": "sha256", "digest": "<64 hex chars>" } }`. The hash covers only `summary`, `description`, `acceptanceCriteria` and `status`: a canonical JSON object of those four keys (keys sorted, no insignificant whitespace, strings kept as they are), hashed as UTF-8. `key`, `labels` and `links` are stored but not counted. `assertTicketUnchanged(snapshot, ticket)` hashes the current ticket's counted fields the same way and compares the result with `snapshot.hash.digest`. It reads and writes no files and fetches nothing. A match returns. A mismatch is refused (`ticket_changed`, exit 2, `where` `ticket.json`) and the next action is `factory plan <key>`. A change only to `key`, `labels` or `links` does not count. A run with `--evidence` also stores `evidence: { name, path, sha256, copy_sha256 }`: the digest of the file as given and of the redacted copy. `evidenceChanged` compares both. A run with `--mockup` also stores `mockup: { path, sha256, width, height, viewport? }` and writes the file, unchanged, to `context/mockup.png` (mode 0600). `viewport` is the name of the `ui.viewports` entry of that pixel size. `mockupChanged` compares the digest of the copy and of the file. The [UI screenshots](/reference/ports#ui-browser) of such a run are `runs/<runId>/verify/ui-<step>.png` (mode 0600), beside `mockup.png`, `diff-<step>.png` and `regions-<step>.json` from the [mockup check](/reference/verifiers#the-verifiers).

The run folder holds no checkout. No writer copies a worktree, a `.git` directory or a source tree. `createRunFolder` refuses a folder that already contains `.git`.

## report.md

`writeReport` reads the event log through a read-only handle and finds the run by `runId`. It never writes `runs.status`. It always writes the report, also when a required artifact is missing. A dollar-cap or wall-clock stop rewrites this file for the run that stopped. The heading's run id is that run.

| Section | Fields |
| --- | --- |
| Heading | `Ticket`, `Repo`, `Run id` |
| `## Route` | `Flow`, `Tier` (from the run row) |
| `## Config` | `Config hash` as `sha256:<digest>`, from `runs.config_hash` |
| `## Models` | One `role: model` line per distinct pair in `steps` and `events`. A role from the config with no pair is listed as `unused`. |
| `## Part <n> of <total>: <title>` | Only for a plan with several parts, once the build started, one section per part: `Status` (`done`, `running`, `failed`, `stopped` or `pending`), `Criteria` with their text and the latest `ac_check` result, `Gates` (the latest result of each), `Fix loops`, `Cost`, `Duration` and `Pull request` |
| `## Outside the parts` | Only next to those sections: the cost of the steps that belong to no part, such as `plan` and `explore-1`. With it the part costs add up to the total below |
| `## Pull requests` | Only next to those sections, once every draft is open: whether they are linked as a stack |
| `## Cost and duration` | `Cost (reported)` and `Cost (estimated)` from `events.cost_usd` grouped by `usage_source`; `Cost (total)` when there is more than one group. When no cost was recorded the line is `Cost: missing`; the report never writes a zero total. `Duration` is active time from `runs.started_at` to `runs.ended_at` minus time spent stopped, for example `12m 30s` when there is no stop interval. Time in `awaiting_approval` is included. The report of a passing run is written just before `passed`, so its last event stands in for `runs.ended_at`. |
| `## Workspace` | `Worktree` (the path passed in), `Base commit` (the commit the worktree was created from, or `runs.base_commit` when the run has no worktree) |
| `## Artifacts` | One line per required path, `present` or `missing`, then one line per optional path that exists |
| `## Mockup` | Only after verifying has run: `mockup-vs-UI: skipped, no approved mockup`, or `pass` or `fail` with `vision: not run` when the run has a mockup |
| `## Reproduction` | Only when the run has `repro` events: one line per attempt with its result and file |
| `## Root cause` | Only when a flow E build gave one: the builder's paragraph |
| `## Next action` | Only when the run's current status is a cap or `cost_missing` stop that was recorded: what was spent or elapsed and what to do next. See [Caps and cost](/reference/caps). |

Later tickets add sections; they do not rename these fields.

The worktree path must be absolute and strictly inside the cache root, symlinks resolved. The cache root and the runs folder are siblings under the factory home (or the default cache folder and the default home), so a path under the cache root is never inside the run folder or a protected folder.

## Required artifacts

| Flow | Required |
| --- | --- |
| A, E, H | `plan.md`, `plan.approved`, `evidence/diff.patch`, `report.md` |
| F | `review.md`, `report.md` |

`owner.json` names the factory process that works on the run, or the last one that did ([factory resume](/reference/resume#what-it-does)). It is not listed in the report.

`write-scope.json` is there only while a step runs, or after a crash until the next resume ([Write scope](/reference/write-scope#a-step-that-never-ended)). It is not listed in the report.

Optional, listed when present and never required in this ticket: `ticket.json`, `frozen-tests.json`, `grill.json`, `decisions.md`, `refined-acs.md`, `questions.md`, `mockup.figcraft`, the `context/`, `evidence/gates/`, `evidence/repro/`, `mockup/`, `verify/` and `explore/` directories (even when empty), files under those folders, `evidence/input/` and `prompts/`, and the other flow's files. Paths are relative to `runs/<runId>/`. A later run that has not logged `frozen_tests` reads its own `frozen-tests.json` and does not see an earlier run's file. Resume of a run that has logged `frozen_tests` leaves that run's file.

`canPassFromReport(runFolder)` takes the per-run folder. It is true only when `report.md` records a flow with a required list, lists every required path of that flow as `present`, and each of those files still exists. A missing or unreadable report, an unknown flow, a stale `missing` line or a deleted file gives false. This module has no function that sets `runs.status` to `passed`; the state machine must refuse `passed` when `canPassFromReport` is false. The function still sees only files. For flow A, `transition` also requires an approving `review` event and a `draft_pr` event for each plan part.

## Redaction

`savePrompt` redacts before it writes: first the exact values of environment variables whose names match KEY, TOKEN, SECRET, PASSWORD, PASS, AUTH (not AUTHOR) or CREDENTIAL (and `extraSecrets`), then the token-pattern scan from `src/redaction/`. See [Event log](/reference/event-log#redaction) for the rules. The raw prompt is never written to disk.

`evidence/diff.patch` and `report.md` are written as given. They are not redacted.

## Plan progress

`writeProgress` (`src/run-folder/progress.ts`) writes a section to the end of `plan.md`, between the markers `<!-- factory:progress:begin -->` and `<!-- factory:progress:end -->`. It lists the current step, the done steps and the last result, and is rewritten each time [`factory resume`](/reference/resume) starts and a step finishes. The rest of the file is left as it was; a missing `plan.md` is created holding only the section.

The progress section is not part of what a person approves. `approvedContent(markdown)` is the file with that section removed, and `approvalHash(markdown)` is the sha256 (hex) of that text. Rewriting the progress never changes the hash; any other edit to `plan.md` does.

## Approval integrity

`openPlanApproval(run)` is the write handle. `readPlanApproval({ env, reader, repo, ticket, runId })` is the read-only handle: it takes `EventLogReadOnly` and never writes or unlinks. Both resolve `plan.approved` through `RunFolder.run(runId).planApproved.path`.

```mermaid
flowchart TD
  approve["factory approve / dev-approve"] --> open["openPlanApproval(run)"]
  revise["factory revise"] --> open
  runCmd["factory run / resume / stub build"] --> open
  inspect["inspect read.ts / step.ts / gates.ts"] --> readH["readPlanApproval"]
  open --> record["record: approvals row, then plan.approved"]
  open --> voidH["void: unlink plan.approved"]
  open --> assertH["assertCurrent"]
  readH --> folder["run(runId).planApproved"]
  record --> folder
  voidH --> folder
  readH --> rows["approvals rows"]
  assertH --> rows
```

CLI writes and pipeline checks go through the run handle. The inspector uses the read-only handle. `read.ts` and `gates.ts` still pair on the row hash of the current `plan.md`; the file is not required for those two lookups.

- `factory approve` calls `PlanApproval.record`, which appends an `approvals` row and writes `plan.approved` (`hash`, `approver`, `client`, `approved_at`). The approver is `user` and the client `cli`, or the name given with `--client`. It does not build. The next command is `factory run <ticket>`.
- An approval is current when the `hash` in `plan.approved` equals `approvalHash` of `plan.md` and an `approvals` row of the run has that hash. A progress-section edit stays current. Any other edit, or a missing file, does not.
- `factory revise` calls `PlanApproval.void`, which removes `plan.approved` and leaves the row. A revise that writes identical bytes still needs a new `factory approve`.
- `factory run`, `resume` and the stub build call `assertCurrent` before building. No approval is `approval_missing`; a plan that does not match is `plan_changed_since_approval`.

## Permissions

Directories are `0700` and files `0600`. Every writer sets `0600` after it writes, also on an existing file. `createRunFolder` on an existing run folder tightens everything in it that the current user owns, and the factory home, `runs/` and `runs/<repo>/` themselves. It does not walk any other folder and does not follow symlinks.

## Clean

[`factory clean`](/reference/clean) leaves the run folder and every file in it.

## Errors

Each is a `FactoryError` with `where` and `next`.

| Code | Exit | When |
| --- | --- | --- |
| `run_folder_invalid` | 2 | A non-slug repo is refused earlier as `repo_name_invalid` by `repoNameOf` and `factory init`, before a run row is written. This code still refuses a `repo`, `ticket` or `step` that is not a slug when a path is built, including a repo stored by an older version; a run folder inside the work repo; a folder that already contains `.git`; a writer called before `createRunFolder`; a `worktreePath` that is relative or not strictly inside the cache root. |
| `run_not_found` | 2 | `writeReport` was given a `runId` that is not in the event log. |

## Not in this ticket

A factory command, the inspector, worktree creation (see [Worktrees](/reference/worktrees)), the run state machine and marking a run `passed`, the plan itself or `plan.approved`, and opening a draft PR.
