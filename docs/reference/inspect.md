---
title: factory inspect (FAC-104)
description: The read-only inspector server on 127.0.0.1. GET and HEAD only. It does not write the event log.
---

# factory inspect (FAC-104)

`factory inspect` serves a read-only page from this install on `127.0.0.1`. It prints the URL it bound and keeps serving. It does not check git, and it does not need a checkout or a repo config. See [The factory command](/reference/cli#factory-inspect).

The server is [Express](https://expressjs.com/) `^5.3.0`, locked at 5.3.0. There is no ORM. When `factory.db` already exists, the event log is opened with `openEventLogReadOnly` and that connection stays open until the server closes. It is not wrapped in a transaction, so a writer that stays open does not hide a committed row. The read model is `src/inspect/read.ts`. It does not call `listRuns`.

## Bind

`inspector.host` and `inspector.port` come from the global config file, over the defaults `127.0.0.1` and `0`. A missing config file uses those defaults and creates nothing. A repo file's `inspector` keys are not read: loading them runs git, and this command skips git.

The config schema still accepts any non-empty host. At startup any host other than the string `127.0.0.1` is refused as `inspect_host_refused` (exit 2) before the socket is created. The message names that host. The process never binds another interface (ADR-010).

Port `0` asks the operating system for a free port. The printed URL is `http://127.0.0.1:<port>` with that port. A port that is already taken is `inspect_port_busy` (exit 2) and nothing is written. `--json` is the usual envelope; `data` is `{ "host": "127.0.0.1", "port": <bound> }`. The process still serves.

## Requests

Only `GET` and `HEAD` are answered. Any other method, including `OPTIONS`, is 405 with an empty body and `Allow: GET, HEAD`. The server does not send `X-Powered-By`.

| Path | Body |
| --- | --- |
| `GET /api/runs` | `{ "schema_version": 1, "runs": [ ... ] }` |
| `GET /api/runs/<id>` | `{ "schema_version": 1, "run": { ... } }` or `{ "schema_version": 1, "run": null }` |
| `GET /api/runs/<id>/events?since=` | `{ "schema_version": 1, "events": [ ... ] }` |
| `GET /api/list` | `{ "schema_version": 1, "runs": [ ... ], "active": { ... }, "week": { ... }, "server": { ... } }` |

A missing `factory.db` still answers `{"schema_version":1,"runs":[]}`, `{"schema_version":1,"run":null}` and `{"schema_version":1,"events":[]}`. An unknown run id is `run: null`. `HEAD` uses the same status and an empty body.

`GET /api/runs` lists every run, newest `last_event_at` first (`started_at` of the latest event, or the run's own `started_at` when it has none). A phase is not pulled in front of a newer finished run, and finished runs are not capped at 10. Each run is `run_id`, `ticket`, `repo`, `flow`, `status`, `last_event_at`, `cost`, `stale`.

`cost` is text. The figure is the same sum as [`factory status`](/reference/status): events with a `cost_usd`. The words differ. Every priced event `reported` is `$1.50 reported`. A mix is `$1.25 reported + est.`. Priced events and none of them `reported` is `$0.25 est.`. A stored `0` that is `reported` is `$0.00 reported`. No priced event is `–` (U+2013), never `$0.00`. When the run also has an event with no `cost_usd`, the text gains a `≥ ` prefix, for example `≥ $1.00 reported`. `factory status` still prints `reported`, `estimated`, and `-`.

`stale` is true only for a phase run whose un-ended process rows all fail `stillMatches`, including a phase run with no process row. The stored status is not written.

`GET /api/runs/<id>` adds `steps`, `processes`, `approvals`, `outcomes` and `gaps` to those fields. SQL NULL is JSON `null`. Steps are in insert order: `step`, `attempt`, `role`, `status`, `started_at`, `ended_at`. Processes are `pid`, `command`, `step`, `started_at`, `ended_at`. Approvals are `plan_hash`, `approver`, `client`, `approved_at`. Outcomes are `outcome`, `reason`, `recorded_at`, oldest first.

`gaps` names a bad field and the rest of the run is still returned. A payload `readPayload` rejects, or a non-JSON payload on any other type, is `events.<id>.payload` and that event's `payload` is `null`. A step whose status is `done` or `failed` with no `ended_at` is `steps.<step>.ended_at`. Event gaps come first, in id order, then step gaps in insert order. A `running` or `pending` step may omit `ended_at`.

`lanes` sits on the run, after `gaps`. It is computed on read. Nothing is written to the database. Events come first, lowest `id` first, then steps in insert order. An event row is `{ "source": "event", "id": <id or null>, "lane": <lane or null> }`. A step row is `{ "source": "step", "step": <step or null>, "attempt": <attempt or null>, "lane": <lane or null> }`. `lane` is `router` for a `route` event, `gates` for a `gate` event, `verifiers` for a `verifier` event, and `reviewer` for a `review` event. A `loop` event uses the parsed payload's `kind`: `revision` is `planner`, `review` is `reviewer`, `fix` is `builder`, and `verify_fail` is `verifiers`. A missing kind, or any other kind, is `null`. Those type lines win over `role`. Any other type uses `role`: `planner`, `builder` and `reviewer` keep that name, and `verifier` is `verifiers`. Anything else is `null`, and the row stays in `lanes`. The event itself stays on `GET /api/runs/<id>/events`. `GET /api/runs` does not include `lanes`. A missing run is still `{ "schema_version": 1, "run": null }` with no `lanes` key. `schema_version` stays `1`.

`GET /api/runs/<id>/events` returns `id`, `type`, `step`, `role`, `started_at`, `payload` for events with `id` greater than `since`, lowest id first. A missing `since` is 0. `since` that is not a string of digits returns an empty `events` array. The payload of a known type is the parsed value, or `null` when the column is null or the parse fails.

Static files come from `inspector-ui/` next to `package.json`, when that directory exists. `/` serves `index.html`. There is no directory listing. Dotfiles are denied. A path that leaves the directory is 404 with the body `Not found`. A missing UI directory is not created; the JSON paths still answer and `/` is 404 `Not found`.

## Event log

A missing `factory.db` starts the server, creates no file, and the run list is empty. An older file is refused with `db_schema_older` (exit 4) and is not migrated. A newer file is refused with `db_schema_newer` (exit 4) and is not changed. The server never calls the event-log writers, `killRun`, or a ticket or git port.

SSE and websockets are later (ADR-010). The UI files this server sends are the static half of P-10.

## Run list page

`npm run build` compiles the CLI, then `vite build --config ui/vite.config.ts` writes `inspector-ui/` next to `package.json`. That directory is gitignored. A missing directory still leaves `/` as 404 and the JSON routes up. How `npm link` ships the directory is still to be verified (P-8).

`AppWrapper` in `ui/app.tsx` wraps every route with the theme class and the top bar: the `factory` wordmark, `inspect`, the Runs link, a read-only chip (`read-only · <host>:<port>` once the list has loaded), and the theme button. The page is a hash router. `/` and any unknown hash path redirect to `#/runs`. Flow and status are search params on that hash. The flow chips are `all` plus each flow that appears in the loaded list. The status chips write `all`, `active` (a phase), `approval` (`awaiting_approval`), `passed`, `needs_human`, `stopped` (`budget`, `timeout`, `cost_missing`, `cannot_reproduce`, `config_drift`, `killed`, `interrupted`, `breach`) or `refused`. A raw run status in the hash still filters that one status, so `#/runs?flow=A&status=killed` still means flow A and status killed. The search box is not in the hash. It matches the ticket, `PR #<n>`, or the PR number, exactly. The page is the Vite app in `ui/`. The run list view is `ui/views/run-list/`. The hook in `ui/hooks/` polls `GET /api/list` every `server.poll_interval_ms`, or every 1000 ms before the first successful body, including when the document is hidden. A failed poll keeps the last body. The hash, the flow filter, the status filter, and the search box stay as they were. Search stays out of the hash. This poll is not the open-run poll. SSE is later (ADR-010). Styles are vanilla-extract classes. Token values stay in `ui/theme.css.ts`, copied from `design/inspector/README.md`.

`GET /api/list` is read-only. It does not call `listRuns`, and it does not read `src/inspect/read.ts`. It does not write, it reads the global config file only, and it does not run git. A missing `factory.db` returns `runs: []`, `active: { "count": 0 }`, `week: { "count": 0, "cost": "–" }` and `server` with `db_schema_version` null, and creates nothing. Document `schema_version` stays `1`. Each run is `run_id`, `repo`, `tier`, `ticket`, `flow`, `status`, `summary`, `cost`, `duration`, `tokens`, `step`, `attempt`, `next`, `last_event_at`, `started_at`, `stale`, `reason`, `cap_usd_effective`, `spent_usd`, `pr`, `fix_loops` and `lanes`, newest `last_event_at` first. `summary` is `ticket.summary` from `ticket.json`, or null when that file is missing. `cost` uses the same words as `GET /api/runs`. `active` counts runs whose status is a phase, and adds `status`, `step` and `ticket` only when that count is 1. `week` counts runs whose `last_event_at` is inside the last 7 days of the server clock. `week.cost` is the merged cost text of those runs, or `–` when none of them has a priced event. `tokens` is the trunc sum of `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens` and `reasoning_tokens`, or `–` (U+2013) when every one is null.

`started_at` is the stored ISO string, or null. `duration` for a run with `ended_at` is the start to that end, and the clock is ignored. An open run with a parseable start uses the server clock as the end. A missing start stays `not finished (no end time recorded)`. An unparseable start stays `unknown (the start and end times do not form a duration)`. `attempt` is the latest attempt of the step `step` names, or null. `stale` is true only for a phase whose un-ended process rows are not live. The stored status is not written. `reason` is the latest `route` event's `reason`, or null. `cap_usd_effective` is the `runs` column, or null. `spent_usd` is `spentUsd` on the latest `run_stop` whose status equals the run status, or null. `pr` is the latest `draft_pr` (`number`, and `url` when the payload has one), or null. `fix_loops` is `{ "count", "cap" }`. `count` is `loop` events whose kind is `fix`. A payload that does not parse is not counted. `cap` is `caps.<flow>.fix_loops` from the built-in defaults (`A`, `E`, `F` and `H` are 2), overridden by the global file. Any other flow, or a null flow, has `cap` null.

`lanes` is an object with the six keys `router`, `planner`, `builder`, `gates`, `verifiers` and `reviewer`. Each value is `pending`, `running`, `done` or `failed`. This object is not the `lanes` array on `GET /api/runs/<id>`, and `laneOf` is unchanged. A step maps by `role`. An event maps by `type`, `role` and, for a `loop`, the parsed `kind`. An unknown type or role maps to no lane and stays in the database. The latest mapped row on a lane wins, ordered by `started_at`. A missing `started_at` sorts first. At the same `started_at`, a step beats an event; two events use the higher `id`; two steps use the higher `rowid`. A mapped event whose row `status` is `failed` contributes `failed`. Any other mapped event, including `ok` and null, contributes `done`. The payload `status` is not read. A mapped step contributes its step status. No mapped row leaves the lane `pending`.

`server` is `host` (`127.0.0.1`), `port` (the bound port), `factory_version`, `db_schema_version` (the integer in `meta`, or null when there is no database) and `poll_interval_ms` (`1000`).

The card key is the ticket. A flow F card with a PR uses `PR #<n>` as the title and puts `ticket <key>` on the start line. Every other card uses the ticket as the title. Each card shows repo, tier (T2 in the warn colour), the start line (`started`, then UTC `HH:MM`, then the age in whole days, else hours, else minutes, or `0m ago` when the gap is under a minute), and the draft PR on that line when the flow is not F. The six lane labels are `router`, `planner`, `builder`, `gates`, `verify` and `review`. Each bar is `pending`, `running`, `done` or `failed`, and the status word is not printed on the lane. A live phase draws the accent border. The status subline and duration are the list payload strings. Cost is that string split into the figure and its label. Tokens on the card are the API sum compacted (`1050` is `1.05k`, `1000000` is `1M`); a non-numeric value, including `–`, is left as it is. Fix loops read `fix loops <count>/<cap>` when `cap` is a number. The subline is the budget cap, else `reason`, else `<step> #<attempt> · live` for a phase that is not stale (`awaiting_approval` is not a phase here), else `next`. The `lanes` array from FAC-100 stays on `GET /api/runs/<id>`. The three tiles are always shown. Active adds `status · ticket` when its count is 1, and does not repeat the step. Need you counts `awaiting_approval` plus `needs_human`, and when that count is not 0 its subtitle is `approval <n> · needs_human <m>`. The week tile label is `<n> runs · 7 days` and the cost figure with its label. Chip counts are of the loaded runs. The footer is `Showing <filtered> of <total> runs`, `factory <version>`, `schema v<n>` only when `db_schema_version` is a number, the bound address, `polling every 1 s`, and `No buttons here change runs, files, PRs or Jira.` The pieces on the left are separated with a middot. It does not say `default port`. No button on the page changes a run, a file, a PR or Jira.
