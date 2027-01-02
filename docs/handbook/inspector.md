---
title: The inspector
description: How to open the local read-only page and read a run, its checks, and a step.
---

# The inspector

`factory inspect` prints a URL, `http://127.0.0.1:<port>`, and keeps serving until you stop the process. The default port is `0`, so the operating system picks a free one. The command does not check git, does not need a checkout, and does not write the event log. Anything other than host `127.0.0.1` is refused before a socket is opened. A port that is already taken is `inspect_port_busy`: stop the other process, or set `inspector.port` to `0` in `~/.factory/config.yaml`. A missing event log still starts the server and shows an empty list, and the first run appears without a restart. It does not create the database.

```mermaid
flowchart TD
  cmd["factory inspect"] --> list["/runs"]
  list --> timeline["Timeline"]
  timeline --> step["Step detail"]
  step --> gates["Gates and verifiers"]
  gates --> events["Event log"]
```

The diagram is the pages you move through. The page is read-only. The line at the bottom of the run list names the host and port. Nothing on the page kills a run, approves a plan, or writes a file. When you open or refresh the inspector, it shows a small conveyor while the first page loads, then a cyan line sweeps the page in. Later pages just say what they are loading. With reduced motion turned on in your system, the conveyor is still and the page fades in.

The run list is `/runs`. Tiles count the active runs and the cost of the last seven days. Flow chips are the flows that actually appear. Status chips are active (a phase), waiting for approval, passed, needs human, stopped, or refused. `abandoned` is shown on the card and is not one of those chips. Search matches a ticket or a pull request number and stays out of the address. A card shows the ticket, the flow, the status and the cost. Cost is `reported` when the model CLI sent a dollar figure, `est.` when factory priced tokens, and an en dash when nothing was priced. The inspector shows every cost rounded half up to whole cents. Totals are added before they are rounded, and the CLI keeps its own precision. A run still in a phase whose process is gone is marked stale. The stored status is left as it is. The line at the bottom of a card is the live step of a working run, the next command of a run that waits or stopped, or the router's reason when it refused the ticket.

Open a card and the address is `/runs/<run_id>`. That is the Timeline. The header names the ticket, the status, and the draft pull request when one was recorded. When a run stops or waits for you, a box under the header says where, why and what to run next, on every tab. Copy puts only the command on the clipboard. A failed gate is named with a link to its log, and a run that got as far as building also has `Copy worktree path`. A run that waits for approval links its plan, and a passed run links its pull requests and asks for the outcome. It says that they are merged after `factory clean` has seen the merge. When the status is still a phase but the process of the run is gone, the box says so, and the duration stops at the last recorded event. A run that works normally has no box. `Run details` at the right end of the header opens a sheet with the things you need less often, from any tab. Escape or Close shuts it.

The sheet has the path of the worktree with Copy. A removed or missing folder keeps the old path and is marked `removed`. If the repo file sets `ui.dev_server` and the folder is still there, it also has a command that starts the app from the worktree on `ui.port`, and the link to open after you start it. The app needs its dependencies installed in that worktree. Stop it before the run goes on: while your copy uses that port, Factory cannot start its own server and the run stops at the UI check. Below that are the run id, the repo, the base commit, the config hash and the plan hash. They are shortened, and Copy gives the full value. The last line is the live process of the run, or that none is running.

```mermaid
flowchart LR
  created["worktree_created"] --> api["GET /api/runs/:id"]
  repoYaml["repos yaml ui"] --> api
  api --> sheet["Run details sheet"]
```

The sheet reads the recorded worktree and the repo `ui` block through the run route. It does not start the dev server. Six lanes show the router, the planner, the builder, the gates, the verifiers and the reviewer. The explorer is on the reviewer lane. Router, gates and verifiers show a duration bar when the event has an end, and a point when it does not. When bars or markers would overlap, the lane packs them onto extra sub-rows and grows to fit. A bar under 10% of the track shows one short caption; hover the bar for the title, purpose, context, command and status beside it. A later attempt of the same step is labelled `<step> · attempt <n>` on the bar and in the Steps table. `review-2` stays its own step. A failed attempt shows the exit reason in plain words next to the status. `malformed` with a later attempt of that step reads `malformed output, retried`. A failed step stays failed on its lane after usage is recorded. While the stored status is still a phase, the page refreshes. It stops when the run has passed or stopped. There is no Files tab, and there is no control that signals a process. The running processes are only listed.

```mermaid
flowchart LR
  run["GET /api/runs/:id"] --> table["Steps table"]
  run --> bars["Timeline bars"]
  table --> name["stepLabel"]
  bars --> name
  table --> why["exitReasonWords"]
```

The Steps table and the timeline bars share `stepLabel`. Only the table shows `exitReasonWords` next to the status.

When the plan has several parts, the Steps table groups the steps by part. The row above each group shows the title, the time, the cost, the state, the fix loops and the pull request of the part. A part that did not start is `pending`. The header names the part the run is in or stopped in, and links every pull request once they are open. The Flow tab has a tile for each part above the map. It opens on the part the run is in, and a click on an earlier part shows how that part went. On the run list the card says how many pull requests there are, such as `3 PRs`.

A flow C run also has a Refinement tab, `/runs/<run_id>/refinement`: the open questions, `decisions.md`, `refined-acs.md`, the saved mockup version and its PNGs, and the commands to type in a terminal. The decisions and criteria come from `grill.json`, so a hand edit of the markdown files does not show. A run refined before that file existed shows that they cannot be read. After the approval the tab names the approved version, who approved it and the next command, `factory plan`. Each open question then reads as accepted with its recommended answer, also under `decisions.md`. The list card says whether the run is paused, being revised or approved. The page cannot approve or ask for changes.

Gates & verifiers is `/runs/<run_id>/gates`. It starts with a row per acceptance criterion: the check, and pass, fail, manual, no row, or not run yet. The line beside the heading names the ones that fail. Below it each gate command is shown with its result, its time and its log, then the two code checks. When the gates ran more than once, each round has its own heading. The newest is on top, and in a round the failures come first, so a gate that failed and later passed does not read as a failure now. A run that has not reached verifying shows not run yet. Event log is `/runs/<run_id>/events`. A status row reads as the old status and the new one. A stop row shows the next action that was stored with it. A row with a payload opens from its chevron to that JSON. A payload the inspector cannot parse opens as the stored text. Filters that match nothing say so and offer `clear filters`.

Flow is `/runs/<run_id>/flow`. It draws every step of the run's flow: what is done, what runs now, what was not reached, and how many fix loops were used. A finished worker step opens its step page. An old refused flow B run shows the router's ten steps instead, and which one refused the ticket. The `flow A · T1` badge in the header shows the same phases in one row on any tab. The page only shows the flow; you act in a terminal.

The Event log and step page times are in your browser's time zone, and the log's Time header names that zone. The run list start and the plan approval time are UTC.

A `factory review` run also has a Review tab, between Gates & verifiers and Event log. It shows `review.md` rendered or raw, with a button that copies it. Its `filter-1` step page lists each finding with `keep`, `low_confidence` or `drop` and the reason. Nothing on either page posts to the pull request.

Each step shows a short line about what it does, such as `Write the reproduction test` for `write_repro`. A `write_repro` step page lists the files it changed, like a build step. A name factory does not know is shown as it is.

In a flow C run, the `grill` step page shows what the planner answered from the repo with the cited lines, the defaults it chose, the open questions and the criteria. It also says whether the citation check sent the reply back. After a change request, `grill.json` holds the newer reply, so the older `grill` page says which step replaced it.

A mockup step page shows what the version was asked to change, the overlap check, and the first PNGs it exported. Its Mockups tab (`?tab=mockups`) shows every PNG of that version, and a click opens one full size. A drawing with overlapping layers was sent back, so its page names the fix step that drew the version again.

The `explore-1` step page shows what the explorer checked in the running app: a verdict per acceptance criterion, what it used of its limits, each action, and the video. Each action names the button or field it used, such as `click button "Delete"`. The player skips the waits while the model thinks and starts at half speed; the saved file has the whole check. Select an action to see it happen in the video. The action that is playing is highlighted in the list and named on the video, and the corner of the video says what it tries. Point at the timeline to see the same for any moment. One round can run several checks, and each has its own name there and above its actions. When the explorer was skipped, reached a limit, failed twice or waits for a login, a banner says so and shows the command to type in a terminal when there is one. Without ffmpeg there is no video, and the page says `no video (ffmpeg not installed)`. Its second tab, Round prompts, shows the prompt of each round. The video stays on your computer. The names of the saved files open in your editor.

A file name on a step page, the Review tab, Gates & verifiers or the Refinement tab opens that file in VS Code on your computer. A finding or a citation opens at its line. Set `inspector.editor: cursor` in `~/.factory/config.yaml` to use Cursor, then start `factory inspect` again. Source files open from the run's worktree. Once `factory clean` has removed it, those names are plain text, and the prompt, plan, logs and other run files still open. The links work only when the browser and the files are on the same computer.

A step label opens `/runs/<run_id>/steps/<step>/<attempt>`. A shorter address, without the attempt, opens the latest attempt of that step. The page opens with what the step produced. The prompt factory sent is at the bottom, under `Request and prompt`, closed until you open it. A step that failed says why in words next to its status. A `review-<n>` Outputs card shows that review's outcome, each criterion as `met`, `unmet` or `missing` with the open ones first, the findings, and the fix step link. An approved review shows findings none and fix step none. A review with no event, or a malformed event, shows the empty panel. A finished build, fix, verify-fix or review-fix step lists how many files that step changed, those files, the run total from the diff, and the review findings. A review-fix step lists the findings of the review it answers. A build or another fix step lists those of the review that followed it. A running step shows outputs pending until it ends. A stopped step shows the run status, why it stopped, and the next command. A done `write_tests` step lists the current frozen test files and the files that attempt changed. It does not show the diff line. Other steps still show the first line of the diff, the plan's checks, and the review findings. The side shows the time and the token counts. Overview is the tab that shows that. Conversation is the other tab. The accent line under the active tab slides, the same line as on the run page. The address is `?tab=conversation` while that tab is open. Without it, the page stays on Overview. On a build step, `?tab=screenshots` opens the screenshots. On any other step that address stays on Overview. It shows the redacted log for that attempt: the prompt excerpt, the CLI lines, and a stopped banner when the step ended without a result event. A tool call with captured output can be opened. An opened DIFF tool result is coloured; other tool output stays plain. One with nothing captured keeps the same row and has no chevron. A finished tool shows how long that call took, from its start line to its completed line. A missing log says so and points back at Overview. A missing prompt is shown as `missing`. Two runs side by side are two browser tabs. The page still has no input box.

```mermaid
flowchart LR
  page["step-detail"] --> hook["useConversation"]
  hook --> hist["GET /conversation"]
  tab["Conversation tab"] --> sse["GET /conversation/stream"]
  hist --> read["readConversation"]
  sse --> poll["pollConversation"]
  read --> file["runs/runId/conversations/stem.ndjson"]
  poll --> file
```

Overview and Conversation both load the historical JSON, so the button can show the event count either way. The stream opens only on the Conversation tab, and only while the step is running. Its new lines show in the log as they arrive, and stay when you change tab or the step ends. The file is only read.

A plan step shows the plan file under Outputs, read-only, as the rendered text or the source. In the rendered view, fenced `json`, `yaml`, `yml`, `diff`, `bash`, `sh`, `shell`, `typescript` and `ts` blocks are coloured. Inline code, unlabeled fences, `js`, and other languages stay plain. An approved plan also lists the other two approval appearances under the approval line. The page says when the file is missing or no longer matches the approval. Details: [factory inspect](/reference/inspect).

```mermaid
flowchart LR
  step["plan step Overview"] --> hook["useRunStep"]
  hook --> api["GET /api/runs/id/steps/plan/attempt"]
  api --> file["run folder plan.md"]
  api --> view["PlanViewer"]
```

The diagram is the plan step reading `plan.md` through the step route the page already calls.

On a build step the Screenshots tab and the Overview strip show the PNGs that step saved, in capture order. A running build shows the shots saved so far. A build that saved none says so and links to the conversation. Both are read-only. `factory clean` leaves those files. A build that saved none says so. Any other step stays on Overview and Conversation. Details: [factory inspect](/reference/inspect).

```mermaid
flowchart TD
  build["step id build"] --> tab["Screenshots tab"]
  build --> strip["Overview strip"]
  other["any other step"] --> stay["Overview or Conversation"]
  tab --> read["readScreenshots"]
  strip --> read
```

Fix loops on a card show the gate fixes or the verify-fix steps, whichever has more, next to the limit for each kind. Review fixes are not included. Duration on a card and in the run header is time the run spent in a phase. Time spent stopped is left out. The approval wait stays inside that duration and still has its own line.

Details: [factory inspect](/reference/inspect).
