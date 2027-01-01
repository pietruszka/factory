---
title: Event log (FAC-15)
description: The SQLite event log at factory.db - location, pragmas, schema version and migrations, tables, append-only triggers, the one-active-run index, redaction, permissions and errors.
---

# Event log (FAC-15)

The event log is the factory's SQLite database. It records runs, steps, events, gate rows, processes, approvals, shadow verdicts and outcomes. The code is `src/event-log/`. [`factory status`](/reference/status) reads it through the read-only open; `kill` and `resume` write to it.

The per-run folder that sits next to it under the factory home is described in [Run folder](/reference/run-folder).

The code that writes run statuses, step checkpoints and loop events through it is described in [Run state](/reference/run-state). The `usage` and `run_stop` events, `cost_usd` summing and `cap_usd_effective` are described in [Caps and cost](/reference/caps).

## File and driver

- **Driver.** Node's built-in `node:sqlite` (`DatabaseSync`), needs Node `>=22.13`. There is no SQLite npm dependency. Node 22 prints an `ExperimentalWarning` on stderr the first time the module loads. `@types/node` 20 has no typings for it, so `src/event-log/node-sqlite.d.ts` declares the few members used; delete that file when `@types/node` is upgraded. The module is loaded with `createRequire`, because the vitest runner cannot resolve a static `node:sqlite` import.
- **Location.** `dbPath` from `resolveFactoryPaths` (see [Configuration](/reference/configuration)): `<home>/factory.db`, that is `~/.factory/factory.db` or `$FACTORY_HOME/factory.db`.
- **One writer.** The event log module is the only writer. `openEventLog({ env, deps, extraSecrets?, factoryVersion? })` opens it for writing and creates or migrates it. `openEventLogReadOnly({ env })` opens the same file with `readOnly: true`, for `factory inspect`.
- **No raw handle.** The `DatabaseSync` object is not part of the API. Two diagnostics exist: `pragmas()` on the writable handle reads the four settings below back, and `query(sql, ...params)` on the read-only handle runs one read statement (a write throws).

## Pragmas

Set on every writable open:

| Pragma | Value | Why |
| --- | --- | --- |
| `journal_mode` | `WAL` | A read-only connection can read while the writer is open. |
| `synchronous` | `NORMAL` | With WAL the file stays consistent after a process crash. The last frames not yet checkpointed can be lost on power loss; that case is not tested in the MVP. |
| `foreign_keys` | `ON` | The references below are enforced. |
| `busy_timeout` | `5000` | Wait up to 5 seconds for a lock. |

## Schema version and migrations

`meta` holds `schema_version` (an integer as text) and `factory_version_created`. The current version is `5`. Version 2 rebuilds `runs` so `status` may be `abandoned`, and recreates `runs_one_active` so that status no longer holds the slot. Version 3 rebuilds `runs` so `status` may be `reproducing` or `drafting`, and recreates `runs_one_active` unchanged. Version 4 rebuilds `runs` so `status` may be a flow C status (`context`, `grilling`, `mockup`, `awaiting_mockup_approval`, `changes_requested`, `approved`), and recreates `runs_one_active` so that `approved` no longer holds the slot. Version 5 adds `processes.start_time`. The first writable open of an older file applies that batch once. Back up `factory.db` before opening it with this build. The upgrade turns foreign keys off for the batch, because a deferred check still fails at commit when `runs` is dropped, then turns them back on. `PRAGMA foreign_key_check` runs before the batches and again before the transaction commits. A row that was already broken is named in the command's success message, `Warning: foreign key violation already present: <table> rowid <rowid>`, and the file still upgrades. A row the upgrade itself introduces rolls the transaction back, so the file stays at its old version. A command that migrates and then refuses does not repeat the warning on the error.

Migrations are a numbered list of SQL batches in `src/event-log/migrations.ts`. A shipped batch is never edited; a change is a new batch with the next number.

- A missing file, or a valid SQLite file at version 0 (no `meta` table, no `schema_version` row, or `schema_version` 0), is migrated forward in one transaction on a writable open. A failed batch leaves the file unchanged.
- A file with a newer version is refused with `db_schema_newer` before anything in it is changed.
- A command that writes opens the writable log before its read-only reader, so the upgrade happens first. `status` and `inspect` stay read-only.
- A read-only open of an older file is refused with `db_schema_older` and does not migrate. Open it with a command that writes once to migrate it.

## Tables (version 5)

Columns named `*_at` are ISO-8601 text. Timestamp columns are ISO-8601 text. Nullable columns are those the Architecture sketch leaves optional, including `tier`, `ended_at`, `cap_usd_effective`, notes and reasons, and the usage, role and checkpoint fields on `events` and `steps`.

| Table | Columns | Notes |
| --- | --- | --- |
| `meta` | `key TEXT PRIMARY KEY`, `value TEXT NOT NULL` | |
| `runs` | `run_id TEXT PRIMARY KEY`, `repo`, `ticket`, `flow`, `tier`, `status`, `base_commit`, `config_hash`, `factory_version`, `started_at`, `ended_at`, `cap_usd_effective REAL` | All text except the last. `status` is checked against the list below. `status` and `ended_at` are mutable. |
| `steps` | `run_id`, `step`, `attempt INTEGER DEFAULT 1`, `role`, `model`, `purpose`, `status`, `exit_reason`, `input_hash`, `cli_session_id`, `started_at`, `ended_at` | Primary key `(run_id, step, attempt)`. `status` is `pending`, `running`, `done` or `failed`. Mutable: this is the checkpoint table. |
| `events` | `id INTEGER PRIMARY KEY AUTOINCREMENT`, `run_id`, `step`, `attempt`, `type`, `role`, `model`, `purpose`, `started_at`, `ended_at`, `status`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `reasoning_tokens`, `cost_usd`, `usage_source` (`reported` or `estimated`), `context_used`, `context_window`, `payload_json` | `type` is non-empty. Token and cost columns are optional. Free text goes in `payload_json`. Append-only. Indexed as `events_run (run_id, id)`. |
| `check_rows` | `id`, `event_id`, `gate`, `item`, `ok INTEGER (0 or 1)`, `note` | One row per checked item of a gate event. Append-only. |
| `processes` | `id`, `run_id`, `step`, `pid INTEGER`, `command`, `started_at`, `ended_at`, `start_time` | `ended_at` is set once through `endProcess`. `start_time` is when the OS says the pid started; a row without it matches no process. On a `killed` run `appendProcess` ends the row at once and throws `run_killed`. |
| `approvals` | `id`, `run_id`, `plan_hash`, `hash_algo`, `approver`, `client`, `approved_at` | Append-only. `hash_algo` defaults to `sha256`. |
| `shadow_verdicts` | `id`, `run_id`, `plan_hash`, `would_approve INTEGER (0 or 1)`, `rows_json`, `created_at` | Append-only. |
| `outcomes` | `id`, `run_id`, `outcome`, `reason`, `note`, `recorded_at` | Append-only. `outcome` is `accepted`, `accepted_with_edits`, `rejected` or `abandoned`. |

Foreign keys: `steps.run_id`, `events.run_id`, `processes.run_id`, `approvals.run_id`, `shadow_verdicts.run_id` and `outcomes.run_id` reference `runs(run_id)`. `check_rows.event_id` references `events(id)`.

Allowed `runs.status` values: the phases `preflight`, `routing`, `planning`, `building`, `gating`, `verifying`, `reviewing`, `opening_pr`, `awaiting_approval`, `reproducing`, `drafting`, `context`, `grilling`, `mockup`, `awaiting_mockup_approval`, `changes_requested`; the terminal `passed` and, for flow C, `approved`; and the stop names `refused`, `config_drift`, `needs_human`, `cannot_reproduce`, `budget`, `timeout`, `cost_missing`, `breach`, `killed`, `interrupted`, `abandoned`.

`passed`, `approved`, `refused`, `breach` and `abandoned` are final. A phase can move to `timeout`, `killed`, `needs_human` or `abandoned`. Those three stops can also move to `abandoned`. The other open stops take that same edge and are not drawn. `abandoned` has no exit.

```mermaid
stateDiagram-v2
  [*] --> phase
  phase --> timeout
  phase --> killed
  phase --> needs_human
  phase --> abandoned
  timeout --> abandoned
  killed --> abandoned
  needs_human --> abandoned
  abandoned --> [*]
```

`factory run` treats a latest `abandoned` run like `refused` or `breach` and plans a new run. `factory resume` refuses it as `run_not_resumable`.

## Writers

`insertRun`, `updateRunStatus`, `updateRunBaseCommit`, `updateRunCap`, `upsertStep`, `appendEvent`, `appendCheckRows`, `appendProcess`, `endProcess`, `appendApproval`, `appendShadowVerdict`, `appendOutcome`, `atomically` and `close()`. `atomically(fn)` keeps all writes of `fn`, or none, while no other process can write. A missing `run_id` is taken from `deps.newId('run')`. A missing timestamp is `deps.toIso(deps.now())`; the event log never reads the clock itself. `factory outcome` calls `appendOutcome` for the latest ended run of the ticket in the current checkout. `factory abandon` calls it for the open run it ends, with outcome `abandoned` and reason `superseded` when `--reason` is omitted. `reason`, when that command writes it, is `style`, `tests`, `behaviour`, `scope`, `incomplete` or `superseded`. `accepted` may omit it.

Every input is validated with a Zod schema before anything is written. Unknown fields are refused rather than dropped.

Known product event types (`worktree_created`, `paths_claimed`, `worktree_removed`, `worktree_install`, `run_status`, `loop`, `part_started`, `part_committed`, `run_stop`, `login_wait`, `draft_pr`, `pr_merged`, `pr_stack`, `mockup_exported`, `mockup_pause`, `mockup_approved`, `ticket_check`, `resumed`, `killed`, `abandoned`, `preflight`, `write_scope`, `route`, `plan_contract`, `repro`, `root_cause`, `frozen_tests`, `gate`, `verifier`, `review`, `explorer`, `review_filter`, `review_warning`, `usage`) also validate `payload` against a per-type schema in `src/event-log/payloads.ts`. A mismatch is refused as `event_invalid` and nothing is written. Other types still store any JSON-serialisable `payload`. Readers use `readPayload(row, type)` so a present but malformed payload becomes `event_payload_invalid` instead of a raw `SyntaxError` or `TypeError`. `readPresentPayload(row, type)` reads a missing row or a missing `payload_json` as “no value” and still refuses a malformed one.

Questions about a run's past go through `openRunHistory(reader, runId)` in `src/event-log/history.ts`: the latest stop saved with a status, the latest review, the phase a stopped run left, and the latest attempt of a step. It takes any reader with a `query` function, so the writers can use it too. Events come back as rows, and the caller picks the read. `history.worktree(read)` gives the latest worktree path and whether it was removed. `readTolerantPayload(row, type)` also reads a malformed payload as “no value”, for a page that must still answer. A list that already holds a run's event rows asks `runHistoryOfRows(rows)` for the latest stop and draft PR, without a query. `currentStepOf(stepRows)` applies the current-step rule of `factory status` to rows that are already loaded. A query that only one caller needs stays with that caller.

`login_wait` has payload `{ tree }`, the git tree of the worktree, written before the dev server of a [login wait](/reference/resume#a-login) starts, so that a resume finds the files that changed since. `mockup_pause` (flow C) has payload `{ approver, questions: [{ kind, question, recommended }], mockup }`, written each time the run starts to wait; the latest one counts. `mockup` is `{ version_id, version_name, file, frame_ids, pngs }`, or null for a ticket without UI. `mockup_approved` has payload `{ version_id, approver, client }`, its `started_at` is the time of the approval, and `version_id` is null when there was no mockup. `plan_contract` has payload `{ valid, approvable, error, questions, repro }`. `error` is only on an invalid plan, and `repro` (`{ test, approach, expected_failure }`) is only on a valid flow E plan. `repro` is one reproduction attempt, with step `write_repro`, status `ok` or `failed` and payload `{ attempt, ok, exit_code, test, result, path }`. `exit_code` is that of the last command run: the typecheck gate when it failed, else the one test. `root_cause` has step `build` and payload `{ text }`, written when the build reply of a flow E run is accepted. `frozen_tests` has status `ok` and payload `{ files: [{ path, sha256, kind }] }`, written each time that run adds files to `frozen-tests.json`, with the whole list. `kind` is `repro` for the reproduction test of flow E and absent otherwise. A flow A run writes it once. Another run of the same ticket appends its own event and replaces the file. `gate` has status `ok` or `failed` and payload `{ command, exit_code, timed_out, log_path }` in that key order. One check row is stored on it, item `gates.<name>`, note `exit <code>` or `timeout after <ms> ms`. A test gate may also store a `gates.test_report` row (note `parsed`) and one `<file>::<name>` row per report test. Other gates stay one row. `verifier` has status `ok` or `failed` and payload `{ verifier, status }` in that key order. `verifier` is `plan_conformance`, `ac_check`, on flow E `repro`, on flow H `lockfile`, or `mockup` for a run with a mockup, which adds `screenshot` (relative to `runs/<runId>/`) and `vision` (`run` or `not run`). `status` is `pass`, `fail` or `inspected_nothing`. Its check rows use that verifier name as the gate column. `review` has status `ok` or `failed` and payload `{ verdict, outcome, problems, findings }` in that key order. `findings` may be omitted on an older row. Each finding is `{ severity, file, line, text }` with `file` and `line` omitted when absent. `severity` is `blocking` or `minor`. `verdict` and `outcome` are `approve` or `changes_requested`. `problems` is the inconsistency lines. The event's `step` and `attempt` are `review-<n>` (`p2-review-<n>` for the second plan part) and that attempt. Older rows leave both columns null. Its check rows use gate `review` and item `ac-<n>`. `explorer` has payload `{ verdicts: [{ ac, verdict, note }], skipped, evidence }`. `verdict` is `seen`, `not seen`, `broken` or `not checkable`. A run that used the explorer has one, with step `explore-1`, status `ok` and one check row per criterion: gate `explorer`, item `ac-<n>`, `ok` only for `seen`, and the verdict and its note as the note, such as `broken: the list stays empty`. Its `evidence` lists `explore/steps.json` and then the trace and video of each attempt that wrote one, relative to `runs/<runId>/`; an older row omits it. A resume after the event is stored adds no second one, unless `--from explore` or `--from review` asks for a new check; the latest one counts. A run that skipped it has `skipped`, the reason, with no verdicts, no evidence, no step, no status and no rows. `review_filter` (flow F) has payload `{ findings: [{ severity, file, line, text, decision, reason }] }`, every reviewer finding with `decision` `keep`, `low_confidence` or `drop`; `file` and `line` are omitted when absent. `review_warning` has payload `{ message }`, a problem that does not stop the run, such as a failed clipboard copy (flow F) or a missing build gate (flow H). A `loop` payload's `kind` is `fix`, `verify_fail`, `revision` or `review`, and `part` is the number of the plan part, absent for a plan with one part. `part_started` has payload `{ part, total, title, base_commit }` and `part_committed` has `{ part, title, commit }`, both only for [a plan with several parts](/reference/run-state#a-plan-with-several-parts-fac-329). `draft_pr` is appended when the draft pull request opens, payload `{ number, url, part }` in that key order. `part` is absent for a plan with one part; with several there is one event per part. `pr_stack` has payload `{ number }`, the number of the stack that links them, or null when the code host has no stacks for the repository; it is written only for a plan with several parts, after the last draft opened. A failed commit, push, or open appends no `draft_pr`. `abandoned` payload is `{ processes }`, the same shape as `killed`. `resumed` payload keys are `from`, `step`, `base_commit`, `cap_usd_effective`, `processes`, `minutes_added`, in that order. `minutes_added` is a whole number of minutes above zero, or `null` when that resume did not grant minutes. A row written before that key existed omits it.

## Preflight event

The `preflight` library appends one event of type `preflight` to a run in `preflight`, with `status` `ok` or `failed` and a `payload` that lists the checks. It sets no `cost_usd`. See [Preflight](/reference/preflight#the-preflight-event).

## Spans used for overhead (NFR-18)

`preflight`, `worktree_created` and `worktree_install` events written by those libraries set `purpose` to `orchestrator` and record `started_at` and `ended_at` from `Deps`. `gate`, `verifier` and `route` record the same two timestamps and do not set `purpose`. `gate` starts before the command and ends when its event is stored. `verifier` starts before that verifier's checks and ends when its event is stored. `route` starts when routing starts and ends when routing ends. The route row is written once the run id exists, before preflight, the run folder and the context pack, with those two times. `preflight` starts when preflight starts and ends when its checks end. Each of the four is still appended once. An older row keeps a null `ended_at`. Payloads are unchanged. `overheadSummary` (`src/cost/overhead.ts`) sums every `steps` interval as model time and every `gate` interval as gate time. Operator wait is each `run_status` whose payload `to` is `awaiting_approval` or `awaiting_mockup_approval`, until the next `run_status`, or until `runs.ended_at` when the run is still waiting. Startup is `preflight` plus `worktree_created` where `purpose` is `orchestrator`. Install is not startup. Orchestrator time is wall duration (`runs.ended_at` minus `runs.started_at`) minus model, gate and operator time. A missing end, or an end before the start, adds nothing. A run with no `ended_at` is refused as `run_not_ended`. The summary does not read the clock. See [M2 exit report (FAC-81)](/reference/m2-exit-report).

## Append-only tables

`events`, `check_rows`, `approvals`, `shadow_verdicts` and `outcomes` have no update or delete method, and `BEFORE UPDATE` and `BEFORE DELETE` triggers abort a raw SQL update or delete too. Event ids increase monotonically, also across reopen. Rows are never deleted by the factory.

## One active run per repo and ticket

```sql
CREATE UNIQUE INDEX runs_one_active ON runs (repo, ticket)
  WHERE status NOT IN ('passed', 'refused', 'breach', 'abandoned');
```

`passed`, `approved`, `refused`, `breach` and `abandoned` are the non-resumable statuses. A run in any other status, including `needs_human`, `killed` and `interrupted`, still holds the slot. A second run for the same repo and ticket is refused as `run_already_active`. Two runs for the same ticket in different repos are allowed. This is the database half of the one-run rule; which files a run holds is a separate check, see [Worktrees](/reference/worktrees#concurrency-adr-007).

## Redaction

Every text column and every JSON payload is redacted before the row is written, except the fields listed below; nothing is written first and scrubbed later. The code is `src/redaction/redact.ts`. Two layers replace text with `[REDACTED]`:

1. **Exact values.** Values of environment variables whose name contains `KEY`, `TOKEN`, `SECRET`, `PASSWORD`, `PASS`, `AUTH` (but not `AUTHOR`, as in `GIT_AUTHOR_NAME`) or `CREDENTIAL`, plus the `extraSecrets` the caller passes. Values shorter than 6 characters are skipped. The environment is read once, at open.
2. **Patterns.** A best-effort scan for the prefixes `ghp_`, `gho_`, `ghu_`, `ghs_`, `github_pat_`, `sk-`, `AKIA`, `xoxb-`, `xoxp-`, `xoxa-` (followed by at least 8 token characters) and for PEM private-key blocks.

Some fields are stored as they are, because the factory reads them back to find a run or a file: `run_id`, `repo` and `ticket`, and in a payload also `path`, `paths`, `allowed_paths`, `restored`, `log_path`, `file`, `pngs` and `screenshot` (`KEPT_FIELDS`). The path of a `step_refusal` comes from the agent, so it is redacted before it is logged.

The scan is not a guarantee: a secret in an unknown format that is not in the environment is stored as it is. Ticket text is not a column yet. When it is stored later (`ticket.json`), the pattern scan is skipped on that field and exact-value redaction of loaded secrets still applies. The probe builds its own secret list (home path, person name, and env secrets), then calls this redactor, including the pattern scan.

## Permissions

A writable open creates the factory home with mode `0700` if it is missing, and sets the home to `0700` and `factory.db` and any `factory.db-wal` and `factory.db-shm` to `0600`, tightening existing files that are too open. It touches no other folder. A read-only open creates nothing and changes no mode.

## Clean

[`factory clean`](/reference/clean) never deletes an event row. `removeWorktree` appends `worktree_removed`, and clean appends one `pr_merged` (`number`, `merged_at`) for each pull request whose merge it sees. Clean reads `runs.ended_at`, the latest `outcomes` row and the latest `draft_pr` event of each plan part (`payload.number`) to decide eligibility.

## Errors

Each is a `FactoryError` with `where` and `next`.

| Code | Exit | When |
| --- | --- | --- |
| `event_invalid` | 2 | An event is missing a required field, has a bad value or an unknown field, or names a run that does not exist. `where` is `events.<field>`. Also when a known event type's `payload` does not match its schema. |
| `event_payload_invalid` | 2 | A stored `payload_json` for a known type is not valid JSON or does not match that type's schema. `where` is `events.<type>.payload`. |
| `row_invalid` | 2 | The same for every other table. `where` is `<table>.<field>`. |
| `run_already_active` | 2 | The one-active-run index refused a write. Names the repo, ticket and the existing `run_id`; `next` points to `factory status`. After building it also names `factory resume <ticket>`. Before building it names `factory abandon <ticket>`, then `factory plan <ticket>`. |
| `db_not_found` | 2 | A read-only open and no file. `factory status` checks for the file first and shows an empty list instead. |
| `db_schema_newer` | 4 | The file's version is above this build's. `next` names the file's version: install a factory that supports it, or restore a backup. |
| `db_schema_older` | 4 | A read-only open of a file below the current version. |
| `db_unreadable` | 4 | The file is not a SQLite database, is corrupt, or cannot be migrated. |
| `db_busy` | 4 | Another process held the lock for longer than the busy timeout. |

## Not in this ticket

A factory command that reads the log, the inspector UI, run folders, worktrees and path overlap, stale-pid marking, reading an older schema without migrating, and storing ticket snapshots.
