---
title: factory inspect (FAC-104)
description: The read-only inspector server on 127.0.0.1. GET and HEAD only. It does not write the event log.
---

# factory inspect (FAC-104)

`factory inspect` serves a read-only page from this install on `127.0.0.1`. It prints the URL it bound and keeps serving. It does not check git, and it does not need a checkout or a repo config. See [The factory command](/reference/cli#factory-inspect).

The server is [Express](https://expressjs.com/) `^5.3.0`, locked at 5.3.0. There is no ORM. The event log is opened with `openEventLogReadOnly`, at startup when `factory.db` already exists and otherwise on the first `/api` request after a factory command has created it. That connection stays open until the server closes. It is not wrapped in a transaction, so a writer that stays open does not hide a committed row. The read model is `src/inspect/read.ts`. It does not call `listRuns`.

## Bind

`inspector.host`, `inspector.port` and `inspector.editor` come from the global config file, over the defaults `127.0.0.1`, `0` and `vscode`. A missing config file uses those defaults and creates nothing. A repo file's `inspector` keys are not read: loading them runs git, and this command skips git.

The config schema still accepts any non-empty host. At startup any host other than the string `127.0.0.1` is refused as `inspect_host_refused` (exit 2) before the socket is created. The message names that host. The process never binds another interface (ADR-010).

Port `0` asks the operating system for a free port. The printed URL is `http://127.0.0.1:<port>` with that port. A port that is already taken is `inspect_port_busy` (exit 2) and nothing is written. The message is `127.0.0.1:<port> is already in use by pid <pid> (<command>).` when `lsof` and `ps` name the listener, and `127.0.0.1:<port> is already in use.` when they do not. The other process is not stopped. There is no `--port` flag. `--json` is the usual envelope; `data` is `{ "host": "127.0.0.1", "port": <bound> }`. The process still serves.

## Flow C

`/runs/<run_id>/refinement` is the Refinement tab, shown for a flow C run. It reads `GET /api/runs/<id>/refinement` and has no approve or changes control: the inspector has no write route for flow C. A person answers with `factory resume` in a terminal.

```mermaid
flowchart LR
  pause["mockup_pause, mockup_approved"] --> read["src/inspect/refinement.ts"]
  docs["grill.json, mockup/*.png"] --> read
  read --> api["GET /api/runs/:id/refinement"]
  api --> hook["useRefinement"]
  hook --> tab["Refinement tab"]
```

The body comes from the latest pause in the event log and `grill.json` in the run folder. `refinement` is null for an unknown run and for a run of another flow. It holds `questions` (numbered as in `questions.md`), `decisions`, `criteria`, `mockup` (version name and id, the file name, and each PNG's name, URL and size) and `approval`. `decisions` and `criteria` are null when `grill.json` is missing or invalid. `mockup` is null for a ticket without UI. A PNG that is not on disk has a null `url`. The PNG route serves only a file named by the latest pause that lies inside the run folder.

The tab shows `factory resume <ticket> --approve` and `--changes --note "..."` only in `awaiting_mockup_approval`, and `factory plan <ticket>` in `approved`. An approved run lists its questions as answered, because approving accepts the recommended answers, and adds one `accepted · recommended` row per question to `decisions.md`. Its mockup note counts the PNGs. While the run is in `changes_requested` no command is shown, because factory refuses an approval then. The note of a change request is not stored in the event log, so the page does not show it.

On `GET /api/list` each run has `refinement_line`: `paused · 0 tokens · FE-123 v1`, `revising mockup · next version v2` or `mockup v2 approved · ready for plan`, and null otherwise. The card shows it in place of the route reason.

### Flow C steps

`src/inspect/refine-step.ts` adds two fields to the step body. Each is null for any other step.

`grill_outputs` is for `grill` and `grill-v<N>`: `answers`, `defaults`, `questions` and `criteria` from `grill.json`, plus this attempt and the ones before it. `problems` is the reason the retry prompt gave, and `sent_back` says whether the attempt before this one was sent back. `grill.json` holds one reply. It belongs to the last grill attempt that is `done` and that a mockup step or a pause came after, because a cap can stop the run before the file is written. Any other attempt has `gap` `replaced`, with the step that replaced it, or `missing`.

`mockup_outputs` is for `mockup-v<N>` and `mockup-v<N>-fix<K>`. A `mockup_exported` event names no step, so version N is the Nth such event of the run, and the drawing that made it is the last `done` drawing of that version. That drawing gets `version_name`, `pngs`, `drawings` and `answering`. `answering` is the note, the number of open FigCraft comments and the overlap lines, read from the step's saved prompt; it is null when the prompt does not hold them. Any other drawing has `gap` `sent_back`, with the fix step that redrew it, or `not_exported`. A payload that does not parse is `malformed`. A PNG that is not on disk has a null `url`.

The mockups route serves a PNG only for the drawing that exported it, only when that version's event names it, and only from inside the run folder.

## Plan parts

`GET /api/runs/<id>` has `parts` only for a plan with several parts whose build has started. A run with one part, and any older run, has no such key and its page has no part rows.

```mermaid
flowchart LR
  events["part_started, part_committed, draft_pr, pr_merged"] --> progress["partProgress in src/run-state/part-progress.ts"]
  plan["parts of plan.md"] --> progress
  progress --> read["readRun parts"]
  progress --> report["report.md"]
  read --> hook["useRunDetail"]
  hook --> steps["Steps table and header"]
```

The page and `report.md` read the same rows, so their part costs match. Each entry has `part`, `total`, `title`, `state`, `fix_loops`, `duration`, `usage`, `pr` and `flow_state`:

- `state` is `done` once the review approved the part, `running` while the run is in a phase, `failed` for `needs_human` and `breach`, `stopped` for any other stop, and `pending` for a part that did not start. The title of a pending part comes from `plan.md`.
- `usage` and `duration` cover the work of the part. A step for the whole ticket, such as `explore-1`, is not in the last part. `duration` is null for a pending part.
- `pr` is the draft of that part, with `merged_at` once it is known to be merged, or null.
- `flow_state` is the [flow map](#flow-tab) of a part that a later part followed. It is null for the latest part, whose map is `flow_state` of the run, and for a part that did not start.

The Steps table puts a row with these figures above the steps of each part (`p2-build` belongs to part 2). Steps after the last part are under `Whole ticket`. The header names the part a run is in or stopped in, links every pull request, and shows the fix loops of all parts with `max <cap> per part`. On `GET /api/list` a run with more than one pull request has `prs`, every number, and the card says `3 PRs`. The search finds each number. `fix_loops.per_part` is `true` when the cap counts per part, and the card then leaves the cap out.

## Editor links

A file name on the page is a link that the browser hands to VS Code or Cursor on the same computer. The server has no route for it: a click sends no request and starts no process.

```mermaid
flowchart LR
  readRun["readRun run_folder, worktree"] --> runDetail["useRunDetail"]
  settings["inspectorSettings editor"] --> useServer["useServer"]
  runDetail --> provider["EditorProvider in RunDetail, StepDetail and ExplorerStep"]
  useServer --> provider
  provider --> link["EditorLink"]
  link --> uri["editorUri in ui/format.ts"]
  uri --> editor["vscode://file or cursor://file"]
```

The route screens put the run and the editor in `EditorProvider`. Each `EditorLink` below them asks `editorUri` for `vscode://file/<path>:<line>`, with every path segment encoded. `inspector.editor: cursor` changes the scheme. See [Factory config](/reference/factory-config).

| Kind | Resolved under | Where |
| --- | --- | --- |
| Run artifact | `run_folder.path`, after `runs/<runId>/` is taken off the front | prompt path, `plan.md`, `evidence/diff.patch`, `frozen-tests.json`, the open screenshot, `review.md`, gate logs, `decisions.md`, `refined-acs.md`, the mockup Files list, `explore/steps.json`, the traces and videos of the explorer, a run file named in the command of a process |
| Source file | `worktree.path` | changed files, frozen tests, review and filter findings, tests in the AC-to-test map, Refinement citations, files named in a criterion or in the next step on the `explore-1` page |

The text stays plain, with no link, in these cases:

- A run artifact that is not in `run_folder.files`, and a changed file whose kind is `deleted`.
- A source file when `worktree` is null, `removed` is true or `exists` is false. Its title says the worktree is unavailable. The page does not fall back to the original checkout, which can hold different code. Run artifacts stay links after `factory clean`.
- A path that is empty, absolute, has a `..` segment or has a backslash.
- Any path before `GET /api/server` has answered.

A line is added only when it is a positive integer. Text inside Markdown, gate notes, the Event log, the Timeline and tool arguments is not linked. A finished run is not polled, so reload the page after `factory clean` to see the change.

## Requests

Only `GET` and `HEAD` are answered. Any other method, including `OPTIONS`, is 405 with an empty body and `Allow: GET, HEAD`. The server does not send `X-Powered-By`.

| Path | Body |
| --- | --- |
| `GET /api/runs/<id>` | `{ "schema_version": 1, "run": { ... } }` or `{ "schema_version": 1, "run": null }` |
| `GET /api/runs/<id>/events?since=` | `{ "schema_version": 1, "events": [ ... ] }` |
| `GET /api/runs/<id>/gates` | `{ "schema_version": 1, "gates": [ ... ], "verifiers": [ ... ], "frozen_paths": [ ... ], "ac_map": [ ... ], "gaps": [ ... ] }` |
| `GET /api/runs/<id>/steps/<step>/<attempt>` | `{ "schema_version": 1, "step": { ... } }` or `{ "schema_version": 1, "step": null }` |
| `GET /api/runs/<id>/steps/<step>/<attempt>/screenshots` | `{ "schema_version": 1, "screenshots": { ... } }` or `{ "schema_version": 1, "screenshots": null }` |
| `GET /api/runs/<id>/steps/<step>/<attempt>/screenshots/<file>` | `image/png`, or 400 `Bad request`, or 404 `Not found` |
| `GET /api/runs/<id>/steps/<step>/<attempt>/mockups/<file>` | `image/png`, or 404 `Not found` |
| `GET /api/runs/<id>/refinement` | `{ "schema_version": 1, "refinement": { ... } }` or `{ "schema_version": 1, "refinement": null }` |
| `GET /api/runs/<id>/refinement/png/<file>` | `image/png`, or 404 `Not found` |
| `GET /api/runs/<id>/explorer` | `{ "schema_version": 1, "explorer": { ... } }` or `{ "schema_version": 1, "explorer": null }` |
| `GET /api/runs/<id>/explorer/video/<attempt>` | `video/webm`, whole or a byte range (206), 416 for a range past the end, or 404 `Not found` |
| `GET /api/server` | `{ "schema_version": 1, "server": { ... } }` |
| `GET /api/list` | `{ "schema_version": 1, "runs": [ ... ], "active": { ... }, "week": { ... } }` |

A missing `factory.db` still answers `{"schema_version":1,"runs":[],"active":{"count":0},"week":{"count":0,"cost":"–"}}`, `{"schema_version":1,"run":null}`, `{"schema_version":1,"events":[]}`, `{"schema_version":1,"gates":[],"verifiers":[],"frozen_paths":[],"ac_map":[],"gaps":[]}`, `{"schema_version":1,"step":null}` and `{"schema_version":1,"screenshots":null}`. An unknown run id is `run: null`. `HEAD` uses the same status and an empty body. An unmatched `/api` path, including `GET /api/runs`, is 404 `Not found`.

`cost` is text. The figure is the same sum as [`factory status`](/reference/status): events with a `cost_usd`. The words differ. Every priced event `reported` is `$1.50 reported`. A mix is `$1.25 reported + est.`. Priced events and none of them `reported` is `$0.25 est.`. The figure is rounded half up to whole cents (`$0.326072` is `$0.33`), after the raw values are added. `detail`, step, event and cap figures round the same way. A stored `0` that is `reported` is `$0.00 reported`. No priced event is `–` (U+2013), never `$0.00`. When the run also has an event with no `cost_usd`, the text gains a `≥ ` prefix, for example `≥ $1.00 reported`. `factory status` still prints `reported`, `estimated`, and `-`.

`stale` is true only for a phase run whose un-ended process rows all fail `stillMatches`, including a phase run with no process row. The stored status is not written.

`GET /api/runs/<id>` adds `steps`, `processes`, `approvals`, `outcomes` and `gaps` to `run_id`, `ticket`, `repo`, `flow`, `status`, `last_event_at`, `cost` and `stale`, plus `started_at`, `ended_at`, `tier`, `base_commit`, `config_hash`, `summary`, `pr`, `fix_loops`, `duration`, `approval_wait`, `approval_from`, `approved_line`, `approval_ended_at`, `marks`, `flow_state`, [`next_action`](#next-action-box) and `totals`. SQL NULL is JSON `null`. `base_commit` is the commit the run started from, also after a resume. When `stale` is true, `duration` ends at `last_event_at`, and `next_action` says that the process is gone. `schema_version` stays `1`. Steps are in insert order: `step`, `attempt`, `role`, `model`, `purpose`, `exit_reason`, `status`, `started_at`, `ended_at` and `usage`. `exit_reason` and `purpose` are the stored values, or null. Processes are `pid`, `command`, `step`, `started_at`, `ended_at`. Approvals are `plan_hash`, `approver`, `client`, `approved_at`. Outcomes are `outcome`, `reason`, `recorded_at`, oldest first.

`summary` is `ticket.summary` from `ticket.json`, or null when that file is missing. `pr` is the latest `draft_pr` (`number`, `url` when the payload has one, and `merged_at` when a `pr_merged` event names it), or null. `fix_loops` is `{ "count", "cap" }`, the same count and cap as the run list. `duration` is active time. The end is `nowIso` while the status is a phase, even when `ended_at` still holds an earlier stop. Otherwise the end is `ended_at` and the clock is ignored. Stopped time, from a `run_status` whose `to` is not a phase until the next whose `to` is a phase, is subtracted. Time in `awaiting_approval` counts, because that status is a phase. The words for a missing end or an unparseable pair stay `not finished (no end time recorded)` or `unknown (the start and end times do not form a duration)`. `approved_line` is `approved` when `readPlanApproval` finds an `approvals.plan_hash` equal to `approvalHash` of `runs/<runId>/plan.md`. The read-only handle does not require `plan.approved` for that line. The approval on the plan step's page goes on with ` · next: factory run <ticket>` while the run is `awaiting_approval`. The time is the latest matching `approved_at`, and that is `approval_ended_at`. No `plan.md`, or no matching hash, leaves both null. `approval_wait` is that matching `approved_at` minus the `started_at` of the latest `run_status` whose payload `to` is `awaiting_approval` and whose `started_at` is at or before that approval. No match, no such status event, or a negative pair is null. The words are the same clock words (`4m 12s`), with no clock fallback. `approval_from` is that same `started_at` when a matching approval exists. With no match it is the latest `run_status` whose payload `to` is `awaiting_approval`, or null. `marks` lists `route`, `gate`, `verifier` and `draft_pr` events whose payload parses, in id order. A parse failure stays a gap and is left out. `preflight` is not a mark. Each mark is `id`, `type`, `started_at`, `ended_at`, `status`, `command`, `flow`, `tier`, `verifier`, `outcome` and `number`. Unused fields are null. `ended_at` on a mark stays null until a writer stores it.

`totals` and each step's `usage` sum only `type = 'usage'` rows. `cost` on the run is unchanged and this page does not read it. A `run_status`, `gate`, `verifier`, `route`, `preflight`, `loop` or `draft_pr` row does not make `totals` partial. `cost` inside the bucket uses the same words as the run `cost`, scoped to that bucket. `detail` is `$0.40 reported + $0.25 est.` when both sources have a priced row, otherwise null. `reported_usd` and `estimated_usd` are the dollar sums (0 when none). The five token columns are null when every value is null, otherwise the sum, and nulls add nothing. `context_used` and `context_window` are the pair on the latest usage row in the bucket. A step's `usage` is the usage rows whose `step` and `attempt` match that row. Unmatched usage still counts in `totals`.

`gaps` names a bad field and the rest of the run is still returned. A payload `readPayload` rejects, or a non-JSON payload on any other type, is `events.<id>.payload` and that event's `payload` is `null`. A `usage` row whose `(step, attempt)` matches no steps row, or whose `step` or `attempt` is null, is `events.<id>.step`. A `gate`, `verifier`, `route`, `preflight` or `draft_pr` row with no step is not a gap. A step whose status is `done` or `failed` with no `ended_at` is `steps.<step>.ended_at`. A steps row with no readable `step`, `attempt` or `status` is left out of `steps` and `lanes`, and each bad field is a gap: `steps.unknown.step`, `steps.<step>.attempt` or `steps.<step>.status` (`steps.unknown.` when the name is bad too). Its usage still counts in `totals`. Event gaps come first, in id order (a payload gap before the step gap of the same event), then step gaps in insert order. A `running` or `pending` step may omit `ended_at`. After those, a missing run folder adds `runs/<repo>/<ticket>` (no absolute path). A `passed` run with no `outcomes` row adds `outcome missing` when `ended_at` is 7 days or more before the inspect clock. Any other status, a younger end, or any outcomes row adds nothing. The clock is this command's `Deps`, and both day counts are inclusive. `factory clean` is not called and still uses a strict greater-than ([factory clean](/reference/clean)). The run page lists `run.gaps` on the timeline tab and writes nothing.

`worktree` and `app_run` sit on the run, after `lanes`. `schema_version` stays `1`. A missing run is still `{ "schema_version": 1, "run": null }` with no new keys. `worktree` is the latest `worktree_created` for the run, parsed with `readPayload`: `path`, `mode` (`linked` or `standalone`), `removed` and `exists`. A missing event or a rejected payload is `worktree: null`. `removed` is true when a later `worktree_removed` names the same folder (`resolveComparablePath`, the same rule as `recordedWorktree`). `exists` is `existsSync(path)` only. A later create after a remove uses the latest create. The path is the stored value; the inspector does not invent one from `runs.repo` or the ticket, and it does not rewrite the path to `~`. `app_run` is `{ "command", "port", "cwd", "url" }` from `<home>/repos/<runs.repo>.yaml` only. `runs.repo` must be a slug. The reader does not call `loadConfig` or `readRepoFiles`, and it does not run git. A missing file, an unreadable file, invalid yaml, a failed `RepoFileSchema` parse, or no `ui` block is `app_run: null`, and the run page still answers. `command` is `ui.dev_server`. `port` is `ui.port`, or null when that file does not set it. `cwd` is `gates_cwd`, the folder Factory itself starts the command in, or null for the top folder. `url` is `ui.url` when it matches `/^https?:\/\/\S+$/`, otherwise null. Global `<home>/config.yaml` `ui` and `gates_cwd` are ignored.

`run_folder` sits after `worktree`. It is `{ "path", "files" }`. `path` is the absolute `<home>/runs/<repo>/<ticket>/runs/<runId>`, where a flow F ticket folder is `pr-<n>`. `files` is sorted and relative to `path`. It lists the regular files that exist among `plan.md`, `review.md`, `decisions.md`, `refined-acs.md`, `frozen-tests.json`, `mockup.figcraft`, `evidence/diff.patch`, and everything under `prompts/`, `conversations/`, `evidence/gates/`, `evidence/screenshots/`, `mockup/` and `explore/`. A symlink that resolves outside the run folder is left out. `run_folder` is null when the folder has no valid name, does not exist, or is a symlink out of the ticket folder. Reading it creates nothing.

`flow_state` is where the run is in its flow, or null for a flow with no definition (D and G). `flowStateOf` in `src/inspect/flow-state.ts` reads it from the run row, the steps and the events, against the steps in `src/event-log/flow-definition.ts`:

| Field | Value |
| --- | --- |
| `phase` | The phase the run is in, or the last one it was in |
| `current` | The id of the step the run is in or stopped in. Null for a finished run |
| `steps` | One row per step of the flow: `id`, `state`, `step` and `attempt` (the latest worker step behind it), `used` and `cap` |
| `stop` | `status`, `reason`, `next` (from `run_stop`) and `exit_code`, or null when the run did not stop. `exit_code` is null when another command ended the run |
| `route` | The payload of the `route` event, with the rule, the decision and the reason, or null |

`state` is `done`, `failed` (a check that sent the run back), `running`, `waiting` (for a person), `stopped`, `skipped` or `pending`. `used` counts the `loop` events of a fix step against `caps.<flow>.fix_loops`, and the attempts of the flow E red run against one more than that. Both are null for any other step. `Owner merges PR` is outside the run. It is `done` once every pull request of the run has a `pr_merged` event, and `pending` before that, with `1 of 3 merged` when only some have one. With several plan parts the state is that of the latest part that started, so its loops and checks are not mixed with those of an earlier part.

```mermaid
flowchart LR
  def["FLOWS in src/event-log/flow-definition.ts"] --> state["flowStateOf in src/inspect/flow-state.ts"]
  log["runs, steps, events"] --> read["readRun in src/inspect/read.ts"]
  read --> state
  state --> api["flow_state in GET /api/runs/:id"]
```

`readRun` passes the rows it already has, so the flow state adds no query and no route.

```mermaid
flowchart LR
  events["factory.db worktree_created"] --> readRun["readRun"]
  yaml["repos/example-frontend.yaml ui"] --> readRun
  readRun --> api["GET /api/runs/:id"]
  api --> hook["useRunDetail"]
  hook --> sheet["RunDetails"]
```

`readRun` takes the latest create event and the repo yaml `ui` block. `useRunDetail` keeps `worktree` and `app_run`. `RunDetails` draws them in the sheet.

### Run details sheet

`Run details` (`run-detail.header.details`) sits at the right end of the header, so it is on every tab. It opens `Sheet` from `ui/components/sheet.tsx`, a native `<dialog>` opened with `showModal()`. The browser keeps the focus inside, closes it on Escape, and gives the focus back to the button. Close does the same. The sheet is `ui/views/run-detail/run-details.tsx`, in this order:

- **Worktree**: the stored path. While the folder is still on disk and was not removed, Copy writes that path. Otherwise the path is muted, with an amber `removed` badge, no Copy and no run command. A run with no `worktree` says so.
- **Run the app**, when `app_run` is set: `(cd <path>/<cwd> && export PORT=<port> && <command>)`, from `appRunCommand` in `ui/format.ts` (POSIX single quotes only when the path is not a safe shell word). Copy writes that full string. A non-null `url` is a link after the words `After you start it, open`, because nothing checks that a server answers.
- **Identifiers**: run id, repo, base (`Head` on flow F), config hash and the plan hash of the latest approval. A long value is shown as its first 8 and last 4 characters, and Copy writes the full one. A value that was not saved is an en dash with no Copy.
- **Process**: each process with `ended_at` null (pid, step, `started_at`, command), or `No process is running for this run.` A run that is `stale` shows that line too.

`lanes` sits on the run, after `gaps`. It is computed on read. Nothing is written to the database. Events come first, lowest `id` first, then steps in insert order. An event row is `{ "source": "event", "id": <id or null>, "lane": <lane or null> }`. A step row is `{ "source": "step", "step": <step or null>, "attempt": <attempt or null>, "lane": <lane or null> }`. `lane` is `router` for a `route` event or a `draft_pr` event, `gates` for a `gate` event, `verifiers` for a `verifier` event, and `reviewer` for a `review` event. A `loop` event uses the parsed payload's `kind`: `revision` is `planner`, `review` is `reviewer`, `fix` is `builder`, and `verify_fail` is `verifiers`. A missing kind, or any other kind, is `null`. Those type lines win over `role`. Any other type uses `role`: `planner`, `builder` and `reviewer` keep that name, and `verifier` is `verifiers`. Anything else is `null`, and the row stays in `lanes`. The event itself stays on `GET /api/runs/<id>/events`. A missing run is still `{ "schema_version": 1, "run": null }` with no `lanes` key. `schema_version` stays `1`.

The run page is `/runs/<run_id>`. That URL opens that run. From top to bottom it is the header, the [next-action box](#next-action-box), the six tiles, the tab bar and the tab. An unknown run id shows `run not found`. `Run details` in the header opens the [sheet](#run-details-sheet). A card with a run id links to `/runs/<run_id>`. A card with no run id is not a link. The page marks Timeline as the current view when the address is `/runs/<run_id>`. That address is the timeline index and does not redirect. `/runs/<run_id>/gates` is Gates & verifiers. `/runs/<run_id>/events` is Event log. `/runs/<run_id>/flow` is [Flow](#flow-tab). Timeline (`run-detail.tabs.timeline`), Gates & verifiers (`run-detail.tabs.gates`), Event log (`run-detail.tabs.event-log`) and Flow (`run-detail.tabs.flow`) are `NavLink`s. Timeline uses `end`, so it is active only on the index. The active tab is the matched route. The tab bar is those four links. One accent line slides under the active link (`ui/components/tab-bar.tsx`). The step page uses that same bar. The Steps label is not in the tab bar. The Steps table stays on the timeline, and the Steps tile stays in the header. The event log is not on the timeline. An unknown segment such as `/runs/<run_id>/nope` replaces the history entry with `/runs/<run_id>`. A bare `/runs/<run_id>/steps` is that unknown segment. `RunDetail` fetches `GET /api/runs/<id>` once for the timeline, events, gates and flow tabs. While the stored status is a phase, that refetch stays on for those tabs. `useRunEvents` runs on the timeline route and the events route, and not on gates. It refetches `GET /api/runs/<id>/events?since=` on `poll_interval_ms` from `GET /api/server`, or every 1000 ms before that body arrives. `useGateEvidence` runs on the gates route only. `since` is the newest id the page has. The events response stays ascending and is appended. Polling stops when the status is no longer a phase, including `passed` and `killed`. The [sheet](#run-details-sheet) shows each process with `ended_at` null. There is no kill control. The run page does not call `GET /api/list`. There is no Files tab. The table is the `steps` rows. Each step label links to `/runs/<run_id>/steps/<step>/<attempt>` for that row. Attempt 1 is the bare step id. Attempt 2 and later are `<step> · attempt <n>`. `review-2` is a different step from `review-1`. A non-`ok` `exit_reason` is shown in plain words next to the status. `malformed` with a later attempt of the same step is `malformed output, retried`. Other reasons, including `timeout` followed by a later attempt, do not add `, retried`. The same attempt label is on the timeline bar. The Σ row is not a link. The plan hash shows while the status is `awaiting_approval`. Next to the status, `approved_line` shows when it is set and is absent when it is null. The page also draws six timeline lanes. Planner, builder and reviewer bars are the step rows. Router, gates and verifiers draw a bar from `marks` when `ended_at` is present, and a point marker when it is null. `draft_pr` stays the marker `open_pr → PR #<number>`. Each lane packs colliding bars and markers into sub-rows with `packLane` in `ui/views/run-detail/pack-lane.ts`: items keep their true start, a caption that would overlap the next item moves to the next sub-row, and the lane track grows by one 48 px row per sub-row. A lane with no collision stays one row. A bar narrower than 10% of the track shows one short caption (`write_tests · 25s`, `typecheck · 4s`, `ac_check · fail`) and puts the title, full purpose, context, command and status on a hover tip beside the bar. A bar or marker past left 72% anchors that caption to the right edge so it grows left. The approval band is present when `approval_wait` is set or the status is `awaiting_approval`, and then the page says `axis compressed`. When `approval_ended_at` is set the band ends at that time and its text is `awaiting approval` plus `approval_wait`. When it is null and the status is `awaiting_approval`, the text is `awaiting approval`. The axis has a start label and an end label and no ticks between them. Both labels use the same unit shape (`0m 0s` with `18m 40s`, or `0s` with `1s`). A run shorter than one second is drawn on a one-second axis. When `ended_at` is at least a minute past the last step or mark and at least ten times that work, the axis stops at the last moment and a hatched strip names the gap. A `timeout` or `refused` run whose end sits on that axis draws the status word there. A refused run's route marker ends with `· refused`. The subtitle follows the axis, so a clipped run does not repeat the full `ended_at` span there. The `lanes` array is not the picture on the page.

```mermaid
flowchart LR
  api["GET /api/runs/:id"] --> hook["useRunDetail"]
  hook --> steps["Steps"]
  hook --> timeline["Timeline barNode"]
  steps --> label["stepLabel"]
  timeline --> label
  steps --> words["exitReasonWords"]
```

`useRunDetail` already carries `attempt` and `exit_reason`. `stepLabel` names a later attempt on the Steps table and the timeline bar. `exitReasonWords` turns a non-`ok` reason into plain words next to the status.

```mermaid
flowchart TD
  db["factory.db events"] --> marksApi["GET /api/runs/:id marks"]
  db --> eventsApi["GET /api/runs/:id/events"]
  marksApi --> detailHook["useRunDetail keeps mark ended_at"]
  eventsApi --> eventsHook["useRunEvents keeps ended_at"]
  detailHook --> timeline["Timeline"]
  eventsHook --> log["EventLog on /events"]
  timeline --> kind{"mark type and times"}
  kind -->|"route gate verifier with both times"| bar["code bar place plus span"]
  kind -->|"ended_at null"| point["point marker"]
  kind -->|"draft_pr"| pr["marker open_pr to PR"]
  bar --> fail{"status failed"}
  fail -->|yes| failedBar["data-state failed"]
  fail -->|no| doneBar["data-state done"]
```

```mermaid
flowchart TD
  lane["Timeline lane items"] --> measure["timeline.tsx span and caption"]
  measure --> cramped{"width under 10%"}
  cramped -->|yes| short["one short caption"]
  cramped -->|no| full["pill name plus purpose and context"]
  short --> edge{"left over 72%"}
  full --> edge
  edge -->|yes| leftGrow["caption anchors to bar right"]
  edge -->|no| rightGrow["caption grows right from left"]
  leftGrow --> pack["packLane first-fit sub-row"]
  rightGrow --> pack
  pack --> track["track height rows times 48"]
  pack --> tip["hover tip beside the bar"]
```

Each lane item keeps its true `place()` start from `timeline-axis.ts`, takes a short or full caption, anchors that caption from the left or the right edge, then `packLane` assigns the first free sub-row and the track grows to fit.

`GET /api/runs/:id` marks feed the timeline. The events hook keeps `ended_at` for the log. A code mark with both times becomes a bar placed by `place`; a null end stays a point; `draft_pr` stays a marker. A failed gate or verifier bar, including `inspected_nothing`, has `data-state` `failed`. A route bar stays `done`. A first load that fails shows `could not load run` (`run-detail.error`) instead of the loading view. A failed events load on `/runs/<run_id>/events` shows `could not load events` (`run-detail.events.error`) in place of the event log, and the header stays. A row whose event has a payload opens inline to that JSON. A `usage` row and the approvals row have no expand control. A payload `readPayload` rejects shows the `malformed` tag; opening that row shows the stored text. When the role, step and type filters match no events, the page says `No events match these filters.` and `clear filters` resets those three. The timeline does not show that line. A failed later poll keeps the last run and the last events and shows no error. A finished run does not poll, so that error stays until the page is opened again.

`GET /api/runs/<id>/steps/<step>/<attempt>` reads one step and writes nothing. It does not call `savePrompt`. `parseAttempt` in `src/run-folder/step-artifacts.ts` accepts only an integer greater than 0. `step` is null when `factory.db` is missing, the run id is unknown, `step` is not a slug, or `attempt` is not an integer greater than 0. Otherwise `step` is `prompt`, `diff`, `plan`, `review`, `gaps`, `plan_outputs`, `review_outputs`, `filter_outputs`, `builder_outputs`, `test_outputs`, `grill_outputs` and `mockup_outputs` (the last two are in [Flow C steps](#flow-c-steps)). `filter_outputs` is null unless the step is `filter-1`: `gap` (`missing`, `malformed` or null) and the `findings` of the latest `review_filter` event, each with `decision`, `severity`, `file`, `line`, `text` and `reason`. `review_outputs.filter_step` is `filter-1` when the run stored a `review_filter` event and has that step. `plan_outputs` is null unless the step is `plan`. On a plan step it is `gap`, the counts from the kept checks (`ac_count`, `test_count`, `manual_count`), `plan_hash` (`approvalHash` of `plan.md`, or null when `gap`), `per_test` (`on` when `context/pack.json` has a non-empty `gates.test_report`, otherwise `off`), the approval word from `readPlanApproval` and `approvalCurrencyOf` (`approved`, `awaiting` or `changed`), and `approved_hash`, `approver`, `client`, `approved_at`, `ticket`. `plan_md` is null unless the step is `plan`. On a plan step it is `state`, `text`, `front_matter`, `body`, `lines`, and `bytes`. `state` is `ok` when this run may read `plan.md` and the file is valid UTF-8, including a file `validatePlan` rejects. `text` is the full file. `front_matter` is the raw YAML between a leading `---\n` and a later line `---`, or null. `body` is the markdown after that fence, or the whole text when `front_matter` is null. `lines` counts the file with one trailing newline dropped. `bytes` is the on-disk byte length. There is no size cap. `pending` is a running plan step with no file this run may show. A plan step reads only `runs/<runId>/plan.md`. A leftover ticket-root `plan.md` is ignored. `missing` is no file and not running. `unreadable` is a file that is not valid UTF-8, or a read that throws for a reason other than `ENOENT`. `factory clean` is not called and does not delete `plan.md`. The hash stays on `plan_outputs`. `review_outputs` is null unless the step matches `review-<n>`. It is `gap` (`missing` when no event matches, `malformed` when the matched payload cannot be read, otherwise null), `outcome` (`approve` or `changes_requested`, or null when `gap` is set), `findings` (the stored array, or null when that review was not recorded), `criteria` (`ac` and `status` `met`, `unmet` or `missing`, from that event's `check_rows` whose gate is `review`), `fix_step` and `fix_attempt` (the latest `review-fix-<n>` steps row, or both null). A payload `findings` array is used as stored. A missing severity, file, or line is null. When the key is absent, `findings` is null. The card says `findings not recorded`, including when `review.md` is in the run folder. The inspector does not read `review.md`. `builder_outputs` is null unless the step is `build`, `fix-<n>`, `verify-fix-<n>` or `review-fix-<n>`, the attempt is `done`, and the latest `write_scope` for that pair is missing, unparsable, or has a non-empty `changes` array. `outputLayout` is not what makes it null. `write_tests` uses `outputLayout` `'tests'`. `test_outputs` is null unless that step's `outputs.state` is null. `frozen` is the latest `frozen_tests` `files` (`path` and `sha256`), or null when that event is missing or the payload does not parse. The event has no step or attempt, so the list is the current record. `files` is that attempt's `write_scope` `changes`, or null when the event is missing or the payload does not parse. `builder_outputs` stays null on that step. `changes` is that latest event's `{ path, kind }` list, in payload order, or `[]`. `run_total` is `{ files, added, removed }` parsed from `evidence/diff.patch`, or null when the file is missing. `files` counts `diff --git` headers. `added` and `removed` count `+` and `-` lines inside `@@` hunks. An empty file is zeros. `prompt` is the text of `runs/<runId>/prompts/<step>.md` when `attempt` is 1, and of `runs/<runId>/prompts/<step>-<attempt>.md` when `attempt` is greater than 1. A missing file sets `prompt` to null and adds the gap `missing`. `factory clean` is not called. `diff` is the first line of `runs/<runId>/evidence/diff.patch`, or null when that file is missing or the line is empty. When this run has no step with role `builder`, `diff` is null and that file is not read. `plan` is each `ac_checks` row `validatePlan` keeps: `ac`, `text` from `context/pack.json`, and `check` (the `test` or `manual` string). A missing `plan.md`, a missing pack, or a plan `validatePlan` rejects leaves `plan` empty and adds the gap `plan.md`. When this run has a `plan` step and none of those rows is `done`, `plan` is empty, `gaps` includes `plan.md`, and `plan_outputs` is the gap shape: `plan.md` and `plan.approved` are not read. Each run reads `runs/<repo>/<ticket>/runs/<runId>/plan.md` and `context/pack.json`. A later run does not replace an earlier run's bytes. A leftover ticket-root `plan.md` or `pack.json` is ignored. `review` is what the review of this step found, in the shape of `review_outputs.findings`. A `review-fix-<n>` step has the findings of `review-<n>`, the review it answers. Any other step has those of the first review after it, in the same plan part. It is `[]` when no such review ran or it found nothing, and null when that review recorded no findings. The `problems` of a review event are contradictions in its verdict, so they are not in it. The page does not read `review.md`. Token columns and the dollar string stay on that step's `usage` in `GET /api/runs/<id>`. `outputs` is on every step body. `state` is `running` while that steps row is `running` and `runs.status` is a phase; `stopped` when the row is `failed`, or `running` after the run has left the phases and is not `passed`, or another non-done row in that same case when this attempt is the current stop; `no_changes` when a done builder step (`build`, `fix-<n>`, `verify-fix-<n>`, `review-fix-<n>`) has a latest `write_scope` for that step and attempt whose `changes` length is 0. A done step with changes, a missing `write_scope`, or a payload that does not parse is `null`, and the page keeps the type layout. `run_status` and `exit_reason` are set on a stopped card. `next_command` is the `run_stop` `next` in this attempt's window (at or after this `started_at`, before the next step's `started_at`): the current stop uses the last event in that window whose status equals the run, else the last event; an earlier failure uses the first. An empty window is null. `pending` on a running card is `ACs`, `Plan hash`, `Approval` for `plan`; `Verdict`, `Findings` for `review-<n>`; `Tests` for `write_tests`; `DIFF`, `SUMMARY` for a builder step; `Output` for any other step id. `schema_version` stays `1`.

`GET /api/runs/<id>/steps/<step>/<attempt>/conversation` reads `runs/<runId>/conversations/<stem>.ndjson` and writes nothing. A bad id, a missing database or an unknown run is `{ "schema_version": 1, "conversation": null }`. Otherwise `conversation` is `stem`, `live` (true only while that step's status is `running`), `secrets` (the count of `[REDACTED]` after a serve-time redaction), `empty_reason` (`null` when the file exists, `missing` otherwise), `prompt_path`, `prompt_bytes` and `records`. A file line that is not one of the log envelopes is returned as `{ "kind": "stdout", "line": "<redacted raw line>", "at": "" }`. `GET .../conversation/stream` is `text/event-stream`. It sends `event: record` for each complete line already on disk, then polls every 200 ms with `Deps.setTimer`. A poll reads the log only when its size or the step status changed. It sends `event: done` with `{"reason":"complete"}` when that step's `ended_at` is set and no partial line remains, or `{"reason":"empty"}` when the file is missing and the step is not running. HEAD returns 200 and ends. The step JSON does not grow a conversation field.

`GET /api/runs/<id>/steps/<step>/<attempt>/screenshots` reads one attempt's PNGs and writes nothing. A bad id, a missing database, an unknown run, a step that is not a slug, or an attempt that is not an integer greater than 0 is `{ "schema_version": 1, "screenshots": null }`. `parseAttempt` is that attempt check, shared with the step and conversation routes. Otherwise `screenshots` is `stem` (`promptStem`), `state`, `dir` and `shots`. `dir` is the relative path, never an absolute path. `screenshotDir` in `src/run-folder/step-artifacts.ts` reads `runs/<runId>/evidence/screenshots/<stem>` when that directory exists and its real path stays inside the run folder. A missing directory returns that same relative path. A leftover ticket-level `evidence/screenshots/<stem>` is ignored. A symlink that leaves the run folder is ignored. The reader does not create the directory. Each shot is `file`, `sequence`, `at`, `bytes` (`stat` size), `width`, `height` and `url`. `file` matches `^\d{2,}\.png$`. `index.ndjson` lines that do not parse, or that repeat a file, are skipped; the first line wins. A trailing partial line is dropped. A PNG on disk that is not in the index is appended with `at` `""`. A file that is not a PNG, whose IHDR is missing or zero, or whose real path is not inside the directory, is left out. `state` is `running` while the step status is `running` (with or without shots), `ok` when shots exist and the step is not running, and `empty` otherwise. A file that is still on disk is served. `factory clean` is not called. `GET .../screenshots/<file>` is 400 `text/plain` `Bad request` when the name is not `^\d{2,}\.png$`, including `../`, before the database or the disk is read. A missing, empty, escaped or non-PNG file is 404 `Not found`. A served file is 200 `image/png` with `X-Content-Type-Options: nosniff` and `Cache-Control: no-store`. HEAD has an empty body. The route is not `express.static`.

```mermaid
flowchart TD
  perRun["runs/runId/evidence/screenshots/stem"]
  dir["screenshotDir in step-artifacts.ts"]
  list["GET .../screenshots"]
  png["GET .../screenshots/:file"]
  gate["step === build"]
  hook["useScreenshots"]
  strip["ScreenshotStrip"]
  gallery["ScreenshotGallery"]
  viewer["ScreenshotViewer"]
  live["running or stopped"]
  none["empty"]
  leftover["evidence/screenshots/stem"] -.-> ignored["not read"]
  perRun --> dir
  dir --> list
  dir --> png
  list --> gate
  png --> gate
  gate -->|yes| hook
  gate -->|no| overview["Overview, no fetch"]
  hook --> strip
  hook --> gallery
  gallery --> viewer
  gallery --> live
  gallery --> none
```

`screenshotDir` in `src/run-folder/step-artifacts.ts` reads only the per-run directory. A leftover flat directory is ignored. A missing prompt, conversation or screenshot stays `missing` or `empty`. The page calls `useScreenshots` only when the step id is `build`, or `p<n>-build` for one part of a plan with several. The strip is the last three shots, each labelled with its file and capture clock. The gallery is the full order: a sequence badge and one line of clock, pixel size and bytes, with a slot for the next file while the step is running and an amber partial banner when a stopped step kept a partial trail. The tab note on a running build is `live · N captured so far`. Empty uses the same neutral mark as a missing conversation. The viewer is CSS fit or 1:1 over the same PNG URL. Any other step id stays on Overview or Conversation and does not request screenshots.

## Next-action box

The box is on every tab (`run-detail.next.<run_id>`). It says where the run stopped or waits, why, and what to run next. `nextActionOf` in `src/inspect/next-action.ts` sends it as `next_action`, and `NextAction` in `ui/views/run-detail/next-action.tsx` draws it. The box changes nothing: a person copies the command into a terminal.

```mermaid
flowchart LR
  events["events: run_status, run_stop, gate, route"] --> action["nextActionOf"]
  facts["approval, outcomes, worktree, process table"] --> action
  action --> api["GET /api/runs/:id next_action"]
  api --> box["NextAction"]
```

| `kind` | When | Commands |
| --- | --- | --- |
| `stopped` | The run stopped or was refused | See below |
| `approval` | `awaiting_approval`, and the plan on disk is not approved. The box links the plan | `factory approve <ticket>` |
| `approved` | `awaiting_approval`, and the plan is approved | `factory run <ticket>` |
| `mockup` | `awaiting_mockup_approval`. The box links the Refinement tab | `factory resume <ticket> --approve` and `factory resume <ticket> --changes --note "..."` |
| `gone` | The status is a phase, but no process of the run is alive. The box links the log of the last step | `factory status <ticket>` |
| `passed` | A passed run with no outcome recorded. The box links every draft pull request of the run | `factory outcome <ticket> accepted` |

The page never asks GitHub. [`factory clean`](/reference/clean) saves each merge it sees as a `pr_merged` event. Until then the page does not know whether a pull request is open, so it does not call it a draft. After that `merged` stands next to the pull request, and the title of the `passed` box counts the merged ones.

```mermaid
flowchart LR
  gh["GitHub"] -->|"mergedAt"| clean["factory clean: worktreeDue"]
  clean --> event["pr_merged event"]
  event --> drafts["draftPrsOf: merged_at"]
  drafts --> api["GET /api/runs/:id pr, parts, flow_state"]
  api --> page["NextAction, PrLink, FlowMap"]
```

The merge time goes from GitHub to the page only through the event log.

`next_action` is null while a run works normally, for an `approved` flow C run, and for a passed run that has an outcome, that a newer run of the ticket replaced, or that is flow F.

A stopped run also has these fields:

- `reason` is the router's reason, the result of the last reproduction, or the exit reason of the last step. It can be null.
- `gate` is the gate that failed in its last round, with its `log_path`, when the run stopped in `gating`.
- `note` is the sentence saved with the stop. It is null when that sentence is only a command.
- `commands` has one bare command. `refused`, `breach` and `abandoned` start again with `factory run`, or have none when a newer run replaced this one. Any other stop uses the first command in `note` (`commandIn`). Without one it is `factory abandon` for a run that `factory resume` refuses, and `factory resume` otherwise. A resume needs the worktree, so without that folder the command is `factory abandon`.

"Copy worktree path" is there when the run has a worktree. A worktree that was removed is named instead.

## Explorer

`GET /api/runs/<id>/explorer` reads what the [explorer](/reference/review#the-explorer) checked and writes nothing.

```mermaid
flowchart LR
  steps["explore/steps.json"] --> read["readExplorer in src/inspect/explorer.ts"]
  log["event log: explorer, login_wait, run_stop, steps"] --> read
  plan["plan.md, context/pack.json"] -->|"criterion texts"| read
  read --> api["GET /api/runs/:id/explorer"]
  steps -->|"recordings[].video"| file["readExplorerVideo"]
  file --> video["GET /api/runs/:id/explorer/video/:attempt"]
```

Verdicts come from the `explorer` event of the current check. Until there is one, they are the ones saved in `steps.json`. An event that a later review or a later attempt replaced does not count, and neither does what that earlier check saved.

| `state` | When |
| --- | --- |
| `running` | The run is in a phase and the current check has no event yet |
| `finished` | The explorer gave a verdict for every criterion. A cap can still have stopped the run right after it, before the event |
| `limit` | A limit stopped the check with a criterion open, and the run waits for a resume. A run from before FAC-343 went on instead, with `not seen: limit reached` filled in |
| `skipped` | The explorer did not run, `--skip-explorer` ended it, or the run went on to the draft PR without its result (`--from opening_pr`). `skipped` holds the reason |
| `login` | The run waits for a person to log in, and was not resumed since |
| `failed` | The run stopped while the explorer had a criterion open, or before its step ended, whatever stopped it |
| `outdated` | The code was reviewed again and the new check has not started |

- `criteria` is one `{ ac, text, verdict, note, own }` per criterion of the plan. `verdict` is null when there is none, and `own` is false when Factory filled it in.
- `progress` is `ok`, `missing` or `invalid` for `steps.json`, or `none` when nothing that was saved belongs to this check. `check` and `actions` are the fields of [`steps.json`](/reference/run-folder#explore-steps-json).
- `attempts` has the status, exit reason, `failure`, `no_video`, video and trace of each attempt of this check. A file is `{ path, bytes }`, and `bytes` is null when it is gone. A video also has its `url`.
- `next` is what the stopped run asks for, in the states `login`, `limit` and `failed`. `url` is the first address the explorer opened.
- `explorer` is null for an unknown run and for one that never got to the explorer.

The video route serves only the file that `steps.json` names for that attempt, and only when its real path is a file inside `runs/<runId>/`.

An explorer that never started has no step row. `marks` on `GET /api/runs/<id>` then holds one `explorer` mark with the reason in `outcome`, until the code is reviewed again.

For an `explore-1` step, `GET /api/runs/<id>/steps/<step>/<attempt>/conversation` returns the saved prompt of each round as a `prompt` record, in order. The explorer writes no conversation log.

The `explore-1` step page draws that body. It is the only step page that calls `useExplorer`.

```mermaid
flowchart LR
  row["Steps table, /runs/:id"] --> page["ExplorerStep, /runs/:id/steps/explore-1"]
  page --> hook["useExplorer, ui/hooks/use-explorer.ts"]
  hook --> api["GET /api/runs/:id/explorer"]
  page --> player["ExplorerRecording and usePlayer"]
  player --> video["GET /api/runs/:id/explorer/video/:attempt"]
  actions["ExplorerActions"] <-->|"seek, playing round"| player
```

- Overview shows the state banner, the usage against the limits, the verdicts, the recording, the actions by attempt and round, and the recorded files. A verdict of the explorer and a criterion that Factory filled in are in separate groups.
- The video plays inside the page and does not start by itself. Selecting an action opens the video of its attempt half a second before the action, or halfway from the action before when that is later. The time of each action in the list is to the millisecond. A round with more than one action has the title of each check above its actions. The action of the moment is marked `playing` in the list and named in the lower-left corner of the video. The upper-right corner of the video shows that round, its title and the time, and so does a tip over the timeline. A round without a saved title is named after its actions, without those that have only a ref, or by its number alone when none is left. The player skips the waits for the model: it keeps half a second before and two seconds after each action (`video-parts.ts`), and every time on the page is without those waits. It starts at half speed, because the actions of a round follow each other fast. The file itself is complete. With more than one attempt there is a tab per attempt, and the last one is shown first.
- A gap has its own line: `no video (ffmpeg not installed)`, a video that was removed, one the browser cannot play, one of an attempt that is still running, and a `steps.json` that is missing or damaged.
- The second tab is Round prompts (`?tab=conversation`), one saved prompt per round. Every other step keeps Conversation.
- `useExplorer` refetches in the states `running`, `login` and `outdated`, and while a run in a phase has no explorer yet. Each change of the state or of an attempt also reads the run again, so the whole page follows a resume. The page has no control that resumes, skips or changes the run. It shows the commands as text.
- For an explorer that never started, the Steps table shows a `skipped` row from the `explorer` mark. It opens the same page at `/runs/<run_id>/steps/explore-1`. Its end, duration, cost and usage are dashes.

## Flow F review

The run body of a flow F run has a `review` object, and any other run has `review: null`. It holds `text` (`review.md` as stored, or null when it is missing or not UTF-8), `draft` (`review.json`, or null when it is missing or invalid), `verdict` (the `outcome` of the latest `review` event), `ticket`, `pr_number` and `pr_url` (from `pull_request.json`), `dropped` (findings the `review_filter` event marks `drop`) and `filtered` (the run has a `filter-1` step).

The run page of a flow F run has five tabs: Timeline, Gates & verifiers, Review (`/runs/<run_id>/review`), Event log and Flow. The header shows the ticket key, the PR title line, the PR link, the suggested verdict and the duration of each step. Review renders the draft from `review.json`. A run with no `review.json`, as runs from before it was written, renders `review.md` as plain markdown. Raw shows `review.md` as stored. The tab has a Rendered / Raw toggle and a Copy review.md button, which writes to the browser clipboard only. When findings were dropped, a footer links to `filter-1`, or only counts them when code dropped every finding and no filter step ran. A missing `review.md` shows an empty panel.

The `filter-1` step page shows why it ran, the counts by decision, links to `review-1` and the Review tab, and one card per finding. The `review-1` page keeps the unfiltered findings and links to `filter-1`. Step pages of a flow F run have no Plan slice.

## Flow C step pages

A `grill` or `grill-v<N>` page reads `grill_outputs`. Its Outputs card has the note `grill.json`, the counts (`step-detail.grill.summary`), a link to the Refinement tab, the citation check (`step-detail.grill.check`) and four lists: answers with their `file:line` citations, You Decide defaults, open questions with their kind, and criteria `AC-<n>`. When the reply was sent back, the check lists each attempt with its exit reason and the problems text from the next prompt. The words `by the citation check` appear only when those problems name bad citations. The line after the attempt chips is `step-detail.attempts.note`. A step with one attempt has no chips, and a grill with one attempt has no line. A missing `grill.json`, or one that a later grill replaced, is `step-detail.grill.gap`. A running or stopped grill keeps the shared pending and stopped cards. The page has no Plan slice and no control.

A `mockup-v<N>` or `mockup-v<N>-fix<K>` page reads `mockup_outputs`. The drawing that exported the version has the note `mockup_exported event`, the saved version line (`step-detail.mockup.summary`), the Answering card (`step-detail.mockup.answering.note`, `.from`, `.fix`), the overlap check with one line per drawing of the version (`step-detail.mockup.drawing.<step>`), and the first three PNGs with `View all <n> →` (`step-detail.mockup.view-all`). The Mockups tab (`step-detail.tabs.mockups`) shows every PNG of that version in three columns. The same viewer as Screenshots opens one full-res. A drawing that was sent back, exported nothing, or has a malformed event shows a gap line on both tabs (`step-detail.mockup.gap`, `step-detail.mockups.gap`), and its tab has no count. A PNG that is gone keeps its tile and says so (`step-detail.mockups.missing.<file>`). When the saved prompt cannot supply the note and the comments, the card is `step-detail.mockup.answering.gap`.

The step page is `/runs/<run_id>/steps/<step>/<attempt>`. On a `build` step (or `p<n>-build`, for one part of a plan with several) the buttons are Overview, Conversation and Screenshots, on the shared sliding tab bar. On a flow C mockup step they are Overview, Conversation and Mockups. Any other step keeps Overview and Conversation. The address keeps the choice: `?tab=conversation` opens the log. On a `build` step, `?tab=screenshots` opens the screenshots, and `?tab=screenshots&shot=<file>` opens that file. A missing or any other `tab` value stays on Overview. On a mockup step, `?tab=mockups` opens the mockups, and `shot=<file>` works the same way. On a step without that tab, `?tab=screenshots` or `?tab=mockups` (with or without `shot`) is Overview, and the address drops `tab` and `shot`. Overview shows the outputs first, then the plan slice. `Request and prompt` is last and closed until you open it (`step-detail.prompt.toggle`). Conversation is the log above. The Conversation button shows the event count (`step-detail.tabs.conversation.count`) on either tab once `GET /api/runs/<id>/steps/<step>/<attempt>/conversation` has loaded. A missing log has no count. That GET runs on Overview. `GET .../conversation/stream` stays on the Conversation tab. `useConversation` puts each streamed line into the loaded log, so the log, the counts and `N events so far` include it, also after the tab is left. There is no input box. An opened DIFF tool result is coloured by `HighlightedText`; generic tool `content` and unparsed error lines stay plain text. On a `build` step the Screenshots button shows the shot count (`step-detail.tabs.screenshots.count`) once the list has loaded, including from Overview. The strip of the last three shots sits after Outputs and before the plan slice. Empty has no count. `/runs/<run_id>/steps/<step>` is the greatest attempt number for that step, and the address stays on the shorter path. The page is the step-detail mockup's two columns. The main column is the breadcrumb, the ticket, the step title, the role, the status, the model, why a failed step failed in words (`step-detail.request.exit`, from `exitReasonWords`), one chip per attempt when there is more than one, the diff, the review, the plan table and the prompt. The rail is the step's start, end, duration and offset, the cost and the five token rows. The start and end clocks are local `HH:MM:SS` (`hourCycle` `h23`) from `localClock` in `ui/format.ts`. Duration and offset stay as spans. An unparsable time is an en dash (`step-detail.rail.started`, `step-detail.rail.ended`). The approval line still uses the UTC slice. A positive count is one slice of the token bar, in order: input in accent, output in text, cache read in accent-border, cache write in muted, reasoning in text-2. A zero is a legend row only. A token count is grouped (`45,279 reported`). The plan table keeps `AC-<n>` on one line. When both context numbers are set, the rail shows that pair. A process row with the same step name shows its pid, times and command. The page calls `GET /api/runs/<id>/steps/<step>/<attempt>` with that number. The API still requires both params. An unknown run shows `run not found`. A run with no matching steps row, or a null `step` body, shows `step not found`. The role is `step-detail.request.role`. The prompt body is `step-detail.prompt.body`. A missing prompt is `step-detail.prompt.gap` with the text `missing`. The diff line is `step-detail.diff`. A plan row is `step-detail.plan.<ac>.ac` (`AC-<n>`), `.text` and `.check`. Review findings are one row each (`step-detail.review.finding.<n>.severity`, `.text` and `.place`), or `step-detail.review.gap` with the text `none` or `not recorded`. On a plan step the Outputs card reads `plan_outputs`: `step-detail.outputs.count`, `.split`, `.note` (`plan.md · approvals`), `.link` (`Plan slice ↓` to `#plan-slice`), `.hash` (the first 8 characters of `plan_hash` plus `..`), `.approval` (`approved · next: factory run <ticket>`, `awaiting approval`, or `plan changed since approval`), `.approval.meta` and `.per-test`. A gap shows `step-detail.outputs.gap` (`plan.md`) instead of the counts and the hash. That step does not show `step-detail.diff` or the review findings. A `review-<n>` step does not show them either. A finished builder step uses the builder card and does not show `step-detail.diff`. Any other step keeps the diff line and the review findings, and does not render the review output ids. A set token column is `step-detail.tokens.<name>` (`input`, `output`, `cache-read`, `cache-write`, `reasoning`) as `<n> reported`. A null column is `step-detail.gap.<column>` as `<column> absent`, including when the dollar source is estimated. The dollar line is `step-detail.cost`, the same words as `usage.cost`. While the stored status is a phase, the page refetches `GET /api/runs/<id>` and this step route on `poll_interval_ms` from `GET /api/server`, or every 1000 ms before that body arrives. The step page does not call `GET /api/list`. A failed run load shows `could not load run` (`step-detail.error`). A failed step load shows `could not load step` (`step-detail.error`). A failed later poll keeps the last step and shows no error. The Outputs card reads `outputs.state` before the plan card and the diff. `running` shows `outputs pending` (`step-detail.outputs.pending`), `running since` the local clock (`step-detail.outputs.since`) plus `written when the step ends`, and one `pending` row per label (`step-detail.outputs.pending.<id>`) with a skeleton bar. `stopped` shows `STOPPED · NO OUTPUTS` in red, then labelled rows: STOP REASON with the run-status pill and the exit reason in words, and NEXT COMMAND as the stored sentence or an en dash in accent when a sentence is stored. Its header note is `no outputs`. `no_changes` shows `+0 −0` and `no changes in this step`. Those three hide `step-detail.diff`. The header note for running and no changes is `evidence/diff.patch`. A done plan still says `plan.md · approvals`. A done `review-<n>` step whose `outputs.state` is null reads `review_outputs`. The note is `review event · review.md` (`step-detail.outputs.note`). `gap` `missing` or `malformed` shows the shared empty panel (`step-detail.outputs.empty.title`) and no error. `approve` is shown as `approved` with `findings: none · fix step: none` (`step-detail.outputs.outcome`, `step-detail.outputs.findings-none`). `changes_requested` stays that word (`step-detail.outputs.outcome`). A non-empty findings list shows the count (`step-detail.outputs.count`, `1 finding` or `N findings` then ` in this review step · no diff`), the scope line (`step-detail.outputs.scope`), `FINDINGS · N` (`step-detail.outputs.findings-label`) and one row (`step-detail.outputs.finding.<n>.severity`, `.text` and `.place`). A missing severity, file, or line is `not recorded`. Null findings are `findings not recorded` (`step-detail.outputs.findings-missing`). The verdict of the review on each criterion comes before the findings: `CRITERIA · <n> of <m> met` (`step-detail.outputs.criteria`) and one row each (`step-detail.outputs.criterion.<ac>`, `unmet`, `missing` or `met`), the ones that are not met first. How each criterion is checked stays on the Plan slice. `FIX STEP` is `→ review-fix-<n>` (`step-detail.outputs.fix`) to `/runs/<run_id>/steps/<fix_step>/<fix_attempt>`, or `none`, with `Fix review findings <n> · started after this review` when the fix step exists. After the three states the page calls `outputLayout`. A `'build'` layout with non-null `builder_outputs` is the builder card. Its note is `evidence/diff.patch` (`step-detail.outputs.note`). On the same line, before that total, the card says `<n> file` or `<n> files` `changed in this step`. The run total is `step-detail.outputs.run-total`: `run total +<added> −<removed> in <n> files`, with `1 file` when `files` is 1, and `run total –` when `run_total` is null. Each file is `step-detail.outputs.file.<path>` and `step-detail.outputs.kind.<path>`. That card does not render `step-detail.diff`. The review findings on it are the same rows. A null `builder_outputs` on a `'build'` layout still shows `step-detail.diff`. A done `write_tests` step reads `test_outputs`. The header note is `frozen-tests.json` (`step-detail.outputs.note`). The label is `current frozen list` (`step-detail.outputs.frozen.label`). Each frozen file is `step-detail.outputs.frozen.<path>` and `.sha` (`sha256`, the first 8 characters, then `..`). A missing event is `step-detail.outputs.frozen.missing` with the text `frozen list is missing`, and the card stays up. Changed files are `step-detail.outputs.file.<path>` and `step-detail.outputs.file.<path>.kind`, under `this attempt` (`step-detail.outputs.changed`). That step does not show `step-detail.diff`, the run total, or review findings. A build step does not show the frozen list. Running, stopped and no-changes are unchanged, and they win over this card.

```mermaid
flowchart TD
  row["steps row"] --> phase{"running and runs.status is a phase?"}
  phase -->|yes| running["outputs.state running"]
  phase -->|no| failed{"failed, or leftover running, or current non-done stop?"}
  failed -->|yes| stopped["outputs.state stopped"]
  failed -->|no| scope{"done builder and empty write_scope?"}
  scope -->|yes| none["outputs.state no_changes"]
  scope -->|no| layout["outputs.state null"]
  layout --> dispatch["outputLayout(step)"]
  dispatch -->|plan| planCard["PlanCard then PlanViewer"]
  dispatch -->|review| reviewCard["ReviewOutputs"]
  dispatch -->|grill| grillCard["GrillOutputs"]
  dispatch -->|mockup| mockupCard["MockupOutputs"]
  dispatch -->|tests| testsCard["TestsCard"]
  dispatch -->|build| built{"builder_outputs set?"}
  built -->|yes| builder["BuilderOutputs"]
  built -->|no| buildCard["BuildOutputs"]
  running --> viewer["PlanViewer when step is plan"]
  stopped --> viewer
  planCard --> viewer
```

`readStep` still classifies first. The page renders that state first. When it is null, `outputLayout` picks the plan card, the review card, the frozen-test card, or the builder card. `builder_outputs` is set only for a done builder attempt that is not the empty-scope case; the page renders the three states before `outputLayout`. A rule sits under the approval line. On a plan step `PlanViewer` is the last block inside the Outputs card. It reads `plan_md` from the same response. `Rendered` is the default. Front matter uses `HighlightedText`. Rendered Plan Markdown fenced blocks whose language is `json`, `yaml`, `yml`, `diff`, `bash`, `sh`, `shell`, `typescript` or `ts` also use `HighlightedText`. Inline code, unlabeled fences, indented blocks, `js`, and unknown languages stay plain `<code>`. `Raw` shows the file text with no highlighter. A changed approval adds the hash callout and the words `on disk`. Missing and unreadable share the dashed empty panel. Pending shows `PLAN.MD pending`.

`GET /api/runs/<id>/events` returns `id`, `type`, `step`, `role`, `started_at`, `ended_at`, `status`, `input_tokens`, `output_tokens`, `cost`, and `payload` for events with `id` greater than `since`, lowest id first. `ended_at` is the stored end time, or null when the column is null. `cost` is `$1.50 reported`, `$0.21 est.`, or an en dash when `cost_usd` or `usage_source` is missing. A missing `since` is 0. `since` that is not a string of digits returns an empty `events` array. The payload of a known type is the parsed value, or `null` when the column is null or the parse fails. When the parse fails and `payload_json` is a non-empty string, that event also carries `payload_raw`, the stored text. Every other event omits `payload_raw`. `GET /api/runs/<id>` does not include `payload_raw`. The detail cell is one line from that payload: a `run_status` is `<from> → <to>`, a `route` is `<flow> · <tier> · rule: <rule>`, a `preflight` is `<n> checks ok` or the failed code, a `gate` is the command and `exit <n>` (or `timed out`), a `verifier` is `<name> · <status>`, a `draft_pr` is `PR #<n>`, a `review` is the verdict, a `loop` is the kind, a `frozen_tests` row is `<n> frozen tests`, and a `run_stop` is its `next`. A `write_scope` names up to two paths outside `node_modules` and counts the rest (`plan.md added`, or `no changes`). A `plan_contract` is `approvable` when it is valid and approvable. A `worktree_created` is `<mode> · <repo>/<ticket>`. A `worktree_install` is that same tail and `exit <n>`. Any other payload, including `usage`, stays `–`. A named payload gap replaces that line. A plan hash longer than 16 characters is shown as its first 8 and last 4. A row with a parsed payload opens from the chevron on the right of Detail to that JSON, pretty-printed with a 2-space indent in stored key order, with `started_at` and `ended_at`. `HighlightedText` colours that JSON. Several rows can stay open. A rejected payload opens the stored text unparsed, with `payload_json · <n> bytes`, `invalid JSON`, and `shown as text, not parsed`. `usage` rows and the approvals row have no chevron and do not open.

```mermaid
flowchart LR
  V["ui/views/run-detail/event-log.tsx"] --> H["ui/hooks/use-run-events.ts"]
  H --> A["GET /api/runs/:id/events"]
  A --> I["src/inspect/read.ts readEvents"]
  I --> DB[("factory.db events.payload_json")]
  I -->|parses| P["payload object"]
  I -->|readPayload rejects| G["payload null + payload_raw"]
  P --> HT["HighlightedText lang=json"]
  HT --> R["row expands to payload JSON"]
  G --> M["malformed row opens raw panel"]
```

The event log reads events through `useRunEvents`. A parsed payload is the JSON an open row shows, coloured by `HighlightedText`. A rejected payload stays `null`, and `payload_raw` is the stored text for the raw panel.

`GET /api/runs/<id>/gates` reads gate and verifier check rows and writes nothing. A missing `factory.db`, a run id that does not parse, or an unknown run id returns `gates`, `verifiers`, `frozen_paths`, `ac_map` and `gaps` as empty arrays. `schema_version` stays `1`. `gates` are the `gate` events in id order whose payload parses: `id`, `round`, `started_at`, `ended_at`, `command`, `exit_code`, `timed_out`, `log_path`, and `checks`. `verifiers` are the `verifier` events in id order whose payload parses: `id`, `round`, `verifier`, `status`, and `checks`. A payload that does not parse is left out. `round` starts at 1 and goes up when a gate or a verifier comes back, because every round starts again from the first one. Gates and verifiers count their own rounds, over all parts of a plan. `checks` are that event's `check_rows` in id order: `item`, `ok` as a boolean, and `note` or null. `frozen_paths` is each `frozen_tests` file `path`, the first time it appears. The page does not use the event row `status` for the word on screen. No check rows, or a verifier payload `status` of `inspected_nothing`, shows `inspected_nothing`. The gate word uses only check rows whose item starts with `gates.`. A per-test row does not flip it. A `gates.*` row with `ok` false shows `failed check`. Every other shown gate or verifier shows `pass`. The verifier table shows that count. The gate table does not. Each check in a cell is its own line. A command is shown with a `$` prefix. An empty verifier check list says `no check rows`. From top to bottom the tab is the acceptance criteria, the code gates and the verifiers. The line beside the first heading counts the criteria that pass and names the ones that fail (`gate-evidence.map.summary`). The result is the second column of the gates and the verifiers. With more than one round, `Rounds` puts a heading over each (`gate-evidence.gates.round.<n>`), the newest round first. In a round the results that are not a pass come first. The duration of a gate is `ended_at` minus `started_at`. The exit code is in the check row. A gate with no check rows shows `exit <n>` there. The criteria are `ac_map`, one item per criterion, with keys `ac`, `text`, `check`, `path`, `manual`, `result` and `note`. Columns are AC, Criterion, Test or check, and Result. The AC cell is `AC-<n>`. Criterion is `text` from `context/pack.json`. A paired test shows `check`, the full `<file>::<name>`, as text and is not a link. `path` stays the file. A `repro.test` mapping is that same path. A paired manual row shows the word `manual` in the test column and `manual` as the result; `check` is the manual string and `note` stays null. The other results are `pass`, `fail` with the check `note` in that cell, `no row`, and `not run yet`. `not run yet` is every row when the run has not reached verifying. It has reached verifying when `runs.status` is `verifying`, `reviewing`, `opening_pr` or `passed`, or when any parsed `run_status` payload has `to` in that set. A `building` run is `not run yet` even if an `ac_check` row is already stored. Once verifying is reached, a manual row is `manual`. Any other row with no check item `ac-<n>` on the latest round is `no row`. `ok` true is `pass`. `ok` false is `fail` and `note` is that check's note, except the note `not verified per test: no test report`, which is the result `not verified per test`. Pairing uses `planOf`. It happens only when `readPlanApproval(...).hashMatches()` is true: `approvalHash` of the current `plan.md` equals some `approvals.plan_hash` for the run. The file `plan.approved` is not required. The hash is that function, so a progress-section edit still matches. Otherwise `gaps` is `hash mismatch`, the criterion rows stay, and each item has null `check`, null `path` and `manual` false. No approval row is that same gap. A missing or unreadable `plan.md` is the gap `plan.md missing`. A missing, unreadable or non-pack `context/pack.json` is `pack.json missing`. Either leaves `ac_map` empty. When both files exist and `validatePlan` rejects the plan, `gaps` is `plan.md`, `ac_map` is empty, and `hash mismatch` is not added. The footer is `N ac_check rows · M frozen tests` (middle dot U+00B7). N is the check count of the latest `ac_check` verifier, the last parsed verifier whose `verifier` is `ac_check`, or 0 when there is none. M is `frozen_paths.length`. The mockup-vs-UI panel is not on this tab. While the gates tab is shown and the stored status is a phase, the page refetches this route on `poll_interval_ms`. A failed first load shows `could not load gates` (`gate-evidence.error`).

```mermaid
flowchart LR
  pack["context/pack.json"]
  plan["plan.md"]
  planOf["planOf"]
  hash["readPlanApproval.hashMatches"]
  approvals["approvals.plan_hash"]
  status["runs.status and run_status"]
  checks["latest ac_check check_rows"]
  frozen["frozen_tests paths"]
  read["readGateEvidence"]
  route["GET /api/runs/:id/gates"]
  hook["useGateEvidence"]
  map["AcMap"]
  pack --> planOf
  plan --> planOf
  plan --> hash
  planOf --> read
  hash --> read
  approvals --> hash
  status --> read
  checks --> read
  frozen --> read
  read --> route --> hook --> map
```

`planOf` turns the pack and `plan.md` into criterion rows or a file gap. `readGateEvidence` pairs those rows only when `readPlanApproval.hashMatches` is true, then sets each result from the run status and the latest `ac_check` rows. `useGateEvidence` parses that JSON and `AcMap` draws the table. The footer reads the same latest round and `frozen_paths`.

Static files come from `inspector-ui/` next to `package.json`, when that directory exists. `/` serves `index.html`. A browser path that is not a file returns that same `index.html`, so `/runs`, `/runs/<run_id>`, `/runs/<run_id>/gates`, `/runs/<run_id>/events`, `/runs/<run_id>/steps/<step>` and `/runs/<run_id>/steps/<step>/<attempt>` reload. An unmatched `/api` path is 404 with the body `Not found`, including `GET /api/runs`. There is no directory listing. Dotfiles are denied. A path that leaves the directory is 404 with the body `Not found`. A missing UI directory is not created; the JSON paths still answer and `/` is 404 `Not found`.

## Time zones

| Time on the page | Zone |
| --- | --- |
| Step page: start and end, `running since`, conversation rows, screenshots | the viewer's zone |
| Event log `Time` column, event and approval rows | the viewer's zone, named in the header, such as `Time (Europe/Warsaw)` |
| Event log opened row: `started_at` and `ended_at` | the stored UTC text, ending in `Z` |
| Run list start line | UTC |
| Plan approval line on the step page | UTC |

The viewer's zone is the browser's, from `viewerZone` in `ui/format.ts`.

## Flow tab

`/runs/<run_id>/flow` draws the flow of the run from `flow_state` and the steps in `src/event-log/flow-definition.ts`. It adds no request. Each stage is a column, each step a card, and the arrows are an SVG layer that is measured from the cards. A dashed arrow is a fix, revise or retry loop, with the used and allowed count (`run-detail.flow-loop.<step>`). A card (`run-detail.flow-step.<step>`) links to the step page when it is a worker step that ended. A code step has no step page and is not a link.

```mermaid
flowchart LR
  api["flow_state in GET /api/runs/:id"] --> hook["useRunDetail"]
  def["FLOWS in flow-definition.ts"] --> view["flowView in ui/lib/flow.ts"]
  hook --> view
  view --> map["FlowMap and FlowArrows"]
  view --> stop["FlowStop"]
  view --> badge["FlowBadge in the header"]
```

`flowView` joins the fixed list of steps with the state the server sent, and three components draw it. What to do with a stopped run is in the [next-action box](#next-action-box). A stopped run still opens on Timeline. A run of flow D or G has no map, and the tab says so (`run-detail.flow.empty`).

The router no longer gives flow B, but old runs keep it. A refused flow B run shows the ten steps the router had then in place of the map (`run-detail.router-step.<n>`). The step that decided is red: step 6 for tier T2, else step 7. Beside it are the stored `route` event (`run-detail.route-event.<field>`) and the command for the changed ticket. `ui/lib/router-checks.ts` holds the words of the steps.

The `flow A · T1` badge in the header is a button (`run-detail.header.flow-badge`). It opens the phases in one row (`run-detail.flow-popover.<run_id>`) with a link to the tab. Escape or a click outside closes it. With no `flow_state` the badge is plain text.

With several plan parts a tile per part sits above the map (`run-detail.flow-part.<n>`). A click opens an earlier part at `?part=<n>`. Without that the page follows the part the run is in, or the last one. A part that did not start cannot be opened. The line above the Build, Gates and Review columns names the part that is shown.

```mermaid
flowchart LR
  latest["events of the latest part"] --> run["flowStateOf: flow_state of the run"]
  earlier["events of an earlier part"] --> own["flowStateOf"]
  own --> merged["earlierPartState: flow_state of the part"]
  run --> merged
  run --> page["RunFlow"]
  merged --> page
```

The steps with `perPart` in `flow-definition.ts` come from the events of the shown part. The other steps run once, so they come from the run. A step that the run is in or stopped in is `pending` on the map of an earlier part, and the stop box stays above the map.

The Fix loops tile says where the loops were used, and the Steps tile names the step that is running.

## Event log

A missing `factory.db` starts the server, creates no file, and the run list is empty. An older file is refused with `db_schema_older` (exit 4) and is not migrated. A newer file is refused with `db_schema_newer` (exit 4) and is not changed. The server never calls the event-log writers, `killRun`, or a ticket or git port.

SSE and websockets are later (ADR-010). The UI files this server sends are the static half of P-10.

## Live-view exit

The live-view exit is a check over a generated log and a fake clock. It does not add a command.

It proves:

- 500 generated runs come back from one `GET /api/list`, and the inspect fake clock has not moved
- a new event is on the open run after 1000 ms of fake page time
- the listen address is `127.0.0.1`, and a non-loopback host is refused before listen
- a browse of the list, the run and the step leaves `factory.db` and the per-run folder `runs/<repo>/<ticket>/runs/<runId>/` byte-for-byte unchanged
- after `killRun`, the page status is `killed`, the process pid is absent, and the page has no kill control

```mermaid
flowchart TD
  seed500["insert 500 runs"] --> listRead["GET /api/list"]
  listRead --> clockStill["fake Deps clock unmoved"]
  fixture["Flow A run_0001 building"] --> inspect["factory inspect"]
  inspect --> bind{"host 127.0.0.1?"}
  bind -->|no| refuse["inspect_host_refused before listen"]
  bind -->|yes| hashBefore["hash factory.db and runs/run_0001"]
  hashBefore --> browse["browse /runs, run, step"]
  browse --> hashAfter["hashes equal"]
  hashAfter --> insert["insert new event"]
  insert --> tick["advance 1000 ms"]
  tick --> eventOnPage["event id on open run"]
  eventOnPage --> kill["killRun"]
  kill --> pageAgain["status killed, pid absent, no kill control"]
```

The diagram is that exit path: the 500-run list read, loopback bind or refusal, the browse hashes, the 1 s poll, then `killRun`.

It does not prove a baseline run with the inspector open, the FR-22 noise rule, gate evidence, event-log filters, deep links, eval, the release gate, the contract suite, or FR-25.

## Dev server

`npm run ui:dev` serves `ui/` with reload. It does not write `inspector-ui/`. `factory inspect` still serves the built page from that directory.

The dev server binds `127.0.0.1` and proxies `/api` to `http://127.0.0.1:<port>`. `<port>` is `FACTORY_INSPECT_PORT` when that variable is non-empty, otherwise `4317`. This command does not read `FACTORY_INSPECT_PORT`. Set `inspector.port` in the global config to the same port. The config default stays `0`.

```sh
factory inspect
npm run ui:dev
```

With `inspector.port` set to `4317`, open the URL `npm run ui:dev` prints. The page loads runs from `/api/list`, the bound address from `/api/server`, and a run from `/api/runs/...` through that proxy. Use a throwaway factory home, as in the [Agent runbook](/agent-runbook).

A change under `src/` still needs `npm run build:watch` and a restart of `factory inspect`. `ui:dev` does not restart it. See [npm scripts](/reference/scripts#ui-dev).

## Run list page

`npm run build` compiles the CLI, then `vite build --config ui/vite.config.ts` writes `inspector-ui/` next to `package.json`. That directory is gitignored. A missing directory still leaves `/` as 404 and the JSON routes up. How `npm link` ships the directory is still to be verified (P-8).

`AppWrapper` in `ui/app.tsx` wraps every route with the theme class and the top bar: the `factory` wordmark, `inspect`, the Runs link and the theme button. The automaton head (`ui/assets/idle-head.svg`) sits before the wordmark. The page is a browser router. `/` and any path the route table does not match redirect to `/runs`. Flow and status are search params on `/runs`. The flow chips are `all` plus each flow that appears in the loaded list. The status chips write `all`, `active` (a phase), `approval` (`awaiting_approval`), `passed`, `needs_human`, `stopped` (`budget`, `timeout`, `cost_missing`, `cannot_reproduce`, `config_drift`, `killed`, `interrupted`, `breach`) or `refused`. `abandoned` is final: the card shows the word with a neutral badge, and it is not the active chip. A raw run status in the search still filters that one status, so `/runs?flow=A&status=killed` still means flow A and status killed. The search box is not in the URL. It matches the ticket, `PR #<n>`, or the PR number, exactly. The page is the Vite app in `ui/`. The run list view is `ui/views/run-list/`: `run-list.tsx` composes `tiles.tsx`, `filters.tsx`, and `run-card.tsx`, and the display rules live in `display.ts`. On `/runs`, `useRunList()` in `ui/hooks/use-run-list.ts` polls `GET /api/list` every `poll_interval_ms` from `GET /api/server`, or every 1000 ms before that body arrives, including when the document is hidden. Every hook in `ui/hooks/` reads through `request` in `request.ts`, and every polling hook takes that interval from `usePollInterval`. `useServer()` in `ui/hooks/use-server.ts` asks once for the whole page. `AppWrapper` does not call `GET /api/list`, so `/runs/<run_id>` does not poll the list. A failed first load shows `could not load runs` (`run-list.error`) instead of the loading view. A later good poll clears that line and shows the list. A failed later poll keeps the last body and shows no error.

On the first screen after the page is opened or refreshed, while it has no data, `QueryGate` in `ui/components/empty-state.tsx` shows the conveyor from `design/automaton/loading/` over the page background, one loop every 2 seconds, with a status line such as `loading runs...`. When the data arrives, a cyan line sweeps the content area left to right in 400 ms, easing in and out, and reveals the page. The top bar does not move. Every later wait shows only the status line, and its page appears with no sweep. The effect adds no wait: it lasts as long as the data takes, plus the sweep. Under `prefers-reduced-motion: reduce` the conveyor is still and the page cross-fades in 150 ms with no sweep. The conveyor keeps moving while it is wiped out: it stays on the page under a CSS `clip-path`, because a view transition would show a still picture of it. `<ViewTransition>` wipes the page in. A browser without View Transitions shows the page at once, under the conveyor and line as they cross.

```mermaid
flowchart LR
  hook["ui/hooks query"] --> gate["QueryGate"]
  gate -->|no data| load["conveyor + status"]
  gate -->|failed| err["could not load ..."]
  load -->|useDeferredValue| vt["ViewTransition wipe in"]
  load -->|data arrives| out["CSS wipe out, still moving"]
  vt --> page["screen"]
```

The diagram shows the gate every screen reads through, and the one deferred render that lets React animate the swap.

```mermaid
flowchart TD
  routes["ui/routes.tsx"] --> run["RunDetail /runs/:runId"]
  routes --> step["StepDetail /runs/:runId/steps/:step/:attempt?"]
  run --> header["header.tsx NavLink"]
  run --> outlet["Outlet context, read with useRun()"]
  run --> runApi["useRunDetail GET /api/runs/:id"]
  outlet --> timeline["index RunTimeline"]
  outlet --> events["RunEvents path events"]
  outlet --> gates["GateEvidence path gates"]
  outlet --> unknown["UnknownRunTab :tab"]
  timeline --> eventsApi["useRunEvents GET /api/runs/:id/events"]
  events --> eventsApi
  events --> log["EventLog"]
  gates --> gateApi["useGateEvidence GET /api/runs/:id/gates"]
  header --> timeline
  header --> events
  header --> gates
  unknown -->|"Navigate replace"| timeline
```

The parent route stays mounted across the timeline, events, gates and flow tabs, so `useRunDetail` runs once. A tab reads the run, and its id, from `useRun()` in `ui/hooks/use-run.ts`, not from the URL. The index child and the events child load events. The event log renders on the events child. The gates child loads gate evidence. The step page is a sibling and does not render this header. An unknown segment replaces the entry with the index route.

`GateEvidence` loads `GET /api/runs/<id>/gates` through `useGateEvidence` on the gates route. `StepDetail` loads the run through `useRunDetail` and the prompt, diff, plan and review through `useRunStep`. It also calls `useConversation` and `useScreenshots`, because Overview shows both counts. `useStepTab` in `ui/views/step-detail/use-step-tab.ts` owns `?tab=` and `?shot=`. Each tab is one component: `StepMain` (Overview), `ConversationTab` and `ScreenshotsTab`. `ScreenshotsTab` loads the counts of the other attempts. A steps-table label links to the numbered step URL. The shorter step URL picks the greatest attempt and uses the same step request. The shell fetches `GET /api/server` once. The run list reads that same response for the footer and does not poll it. Only the run list calls `GET /api/list`. When `GET /api/server` fails, including a stale inspect that answers HTML for that path, the run list still shows. The footer keeps the showing count and omits the version, schema, address and poll interval. The chip stays `read-only`.

The flow filter, the status filter, and the search box stay as they were. Search stays out of the URL. The list poll stays on `/runs`. An open run polls its run query on the timeline, events, gates and flow tabs while its status is a phase. It polls events while the timeline or events route is mounted, and gates only while the gates route is mounted. The step page polls that run and its step query on the same interval, and it does not call `GET /api/list`. SSE is later (ADR-010). Styles are vanilla-extract classes. Shared inspector primitives live in `ui/components/` and `ui/format.ts`. Payload JSON, plan front matter, Plan Markdown code fences, and Conversation DIFF bodies use `HighlightedText`. Empty conversation, screenshots, and plan panels use the shared empty classes in `ui/components/empty-state.css.ts`.

```mermaid
flowchart LR
  row["Conversation DIFF result"] --> ht["HighlightedText lang=diff"]
  ht --> src["highlightSource"]
  src --> rf["refractor/diff"]
  fence["PlanViewer PlanCode"] --> allow{"language in allowlist?"}
  allow -->|yes| ht2["HighlightedText"]
  allow -->|no| plain["default code"]
  ht2 --> src
```

An expanded Conversation `success.diff` body is the patch text inside `HighlightedText`. Generic tool `content` and unparsed error lines stay plain. A rendered plan fence uses `HighlightedText` only when its language is on the allowlist; `js` stays plain. A failed page query uses the shared error line; a pending query shows the loading view described below. Token values stay in `ui/theme.css.ts`, copied from `design/inspector/README.md`.

`GET /api/list` is read-only. It does not call `listRuns`, and it does not read `src/inspect/read.ts`. It does not write, it reads the global config file only, and it does not run git. A missing `factory.db` returns `runs: []`, `active: { "count": 0 }`, `week: { "count": 0, "cost": "–" }`, and creates nothing. Document `schema_version` stays `1`. Each run is `run_id`, `repo`, `tier`, `ticket`, `flow`, `status`, `summary`, `cost`, `duration`, `tokens`, `step`, `attempt`, `next`, `last_event_at`, `started_at`, `stale`, `reason`, `cap_usd_effective`, `spent_usd`, `pr`, `fix_loops` and `lanes`, newest `last_event_at` first. `summary` is `ticket.summary` from `ticket.json`, or null when that file is missing. `cost` is text. The figure is the same sum as [`factory status`](/reference/status): events with a `cost_usd`. The words differ. Every priced event `reported` is `$1.50 reported`. A mix is `$1.25 reported + est.`. Priced events and none of them `reported` is `$0.25 est.`. The figure is rounded half up to whole cents (`$0.326072` is `$0.33`), after the raw values are added. `detail`, step, event and cap figures round the same way. A stored `0` that is `reported` is `$0.00 reported`. No priced event is `–` (U+2013), never `$0.00`. When the run also has an event with no `cost_usd`, the text gains a `≥ ` prefix, for example `≥ $1.00 reported`. `factory status` still prints `reported`, `estimated`, and `-`. `active` counts runs whose status is a phase, and adds `status`, `step` and `ticket` only when that count is 1. `week` counts runs whose `last_event_at` is inside the last 7 days of the server clock. `week.cost` is the merged cost text of those runs, or `–` when none of them has a priced event. `tokens` is the trunc sum of `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens` and `reasoning_tokens`, or `–` (U+2013) when every one is null.

`started_at` is the stored ISO string, or null. `duration` is active time, the same rule as `GET /api/runs/<id>`. A phase uses the server clock as the end even when `ended_at` is set. When `stale` is true the end is `last_event_at` instead, so the time stands still. Any other status uses `ended_at` and ignores the clock. Stopped intervals are subtracted. A missing start stays `not finished (no end time recorded)`. An unparseable start stays `unknown (the start and end times do not form a duration)`. `attempt` is the latest attempt of the step `step` names, or null. `stale` is true only for a phase whose un-ended process rows are not live. The stored status is not written. `reason` is the latest `route` event's `reason` when its `decision` is not `accept`, and null otherwise. `next` is what `factory status <ticket>` names: `nextOf` in `src/status/next-of.ts`. `cap_usd_effective` is the `runs` column, or null. `spent_usd` is `spentUsd` on the latest `run_stop` whose status equals the run status, or null. `pr` is the latest `draft_pr` (`number`, and `url` when the payload has one), or null. `fix_loops` is `{ "count", "cap" }`. `count` is the `loop` events of kind `fix` or of kind `verify_fail`, whichever has more, added up over the plan parts. `revision` and `review` are not counted. A payload that does not parse is not counted. `cap` is still the per-kind `caps.<flow>.fix_loops` from the built-in defaults (`A`, `E`, `F` and `H` are 2), overridden by the global file, so a run that used both kinds can show a count above the cap. Any other flow, or a null flow, has `cap` null.

`lanes` is an object with the six keys `router`, `planner`, `builder`, `gates`, `verifiers` and `reviewer`. Each value is `pending`, `running`, `done` or `failed`. This object is not the `lanes` array on `GET /api/runs/<id>`, and `laneOf` is unchanged. A step maps by `role`. An event maps by `type`, `role` and, for a `loop`, the parsed `kind`. An unknown type or role maps to no lane and stays in the database. The latest mapped row on a lane wins, ordered by `started_at`. A missing `started_at` sorts first. At the same `started_at`, a step beats an event; two events use the higher `id`; two steps use the higher `rowid`. Only a `route`, `draft_pr`, `gate`, `verifier`, `review` or `loop` event sets a lane. `usage` and `write_scope` do not, whether the status is `ok`, `breach` or missing. A mapped event whose row `status` is `failed` contributes `failed`. Any other mapped event of those types, including `ok` and null, contributes `done`. The payload `status` is not read. A mapped step contributes its step status. No mapped row leaves the lane `pending`.

`GET /api/server` returns `server`: `host` (`127.0.0.1`), `port` (the bound port), `factory_version`, `db_schema_version` (the integer in `meta`, or null when there is no database), `poll_interval_ms` (`1000`) and `editor` (`inspector.editor`, or `vscode`). A missing `factory.db` leaves `db_schema_version` null and creates nothing. The read-only log is opened at startup, so a database created after listen stays invisible, and the other fields do not change while the process is up. The page fetches this route once. The run list footer, the polling hooks and the editor links read it. A failed fetch does not hide the run list. `GET /api/list` does not include `server`.

The card key is the ticket. A flow F card with a PR uses `PR #<n>` as the title and puts `ticket <key>` on the start line. Every other card uses the ticket as the title. Each card shows repo, tier (T2 in the warn colour), the start line (`started`, then UTC `HH:MM`, then the age in whole days, else hours, else minutes, or `0m ago` when the gap is under a minute), and the draft PR on that line when the flow is not F. The six lane labels are `router`, `planner`, `builder`, `gates`, `verify` and `review`. Each bar is `pending`, `running`, `done` or `failed`, and the status word is not printed on the lane. A live phase draws the accent border. The status subline and duration are the list payload strings. Cost is that string split into the figure and its label. Tokens on the card are the API sum compacted (`1050` is `1.05k`, `1000000` is `1M`); a non-numeric value, including `–`, is left as it is. Fix loops read `fix loops <count>/<cap>` when `cap` is a number. The subline is the budget cap, else `refinement_line`, else `reason`, else `<step> #<attempt> · live` for a phase that is not stale (`awaiting_approval` is not a phase here), else `next`. The `lanes` array from FAC-100 stays on `GET /api/runs/<id>`. The three tiles are always shown. Active adds `status · ticket` when its count is 1, and does not repeat the step. Need you counts `awaiting_approval` plus `needs_human`, and when that count is not 0 its subtitle is `approval <n> · needs_human <m>`. The week tile label is `<n> runs · 7 days` and the cost figure with its label. Chip counts are of the loaded runs. The footer is `Showing <filtered> of <total> runs`, `factory <version>`, `schema v<n>` only when `db_schema_version` is a number, the bound address, `polling every 1 s`, and `No buttons here change runs, files, PRs or Jira.` The pieces on the left are separated with a middot. It does not say `default port`. No button on the page changes a run, a file, a PR or Jira.
