# Factory Inspector mockups (FAC-32)

Mockups of the read-only inspector that `factory inspect` serves on `127.0.0.1` (PRD FR-13, MVP inspector; see `docs/flow.md` › Run folders and inspect, and `docs/reference/inspect.md`). They were drawn in FigCraft, use the Factory design-system tokens from the landing and docs prototype, and use field names from this repo's event log, run state, run folder and inspect docs.

Updated 2026-12-22 so the frames match the shared inspector chrome at `f87ac79` (FAC-228). Items marked **Proposed** are drawn that way but are not decided yet.

The previous frames, FigCraft files and README are kept unchanged in `deprecated/` for comparison (FAC-138).

These are design files, not code. They live outside `docs/` on purpose: `docs/` is the VitePress site and these should not be published with it.

## Files

| File | What it shows |
| --- | --- |
| `inspector.figcraft` | FigCraft source, 64 frames on one page. Open it in FigCraft. |
| `inspector.fig` | The same file exported as `.fig` (FigCraft's `.fig` export is experimental). |
| `00-overview.png` | All 8 frames on one sheet. |
| `01-run-list-dark.png` | Run list: one card per run (flow, ticket or PR key, summary, six-lane role strip, status, cost, duration, one summed token figure). Newest first, filters by flow and status. |
| `02-run-detail-timeline.png` | Run detail (FE-145), one stacked page: header and six tiles, then the timeline, then the Steps table. No Timeline / Steps tabs. Bars are worker steps; router and verifiers are point markers. The header equals the Σ row. Updated for FAC-235 (mockup FAC-236): the timeline shows sub-row packing. `builder` packs the narrow `write_tests · 25s`, `build · 31s` and `fix-1 · 18s` into 2 sub-rows, and `gates` draws the back-to-back `lint · 2s`, `typecheck · 4s`, `test · 8s` and `build · 3s` as bars packed into 3 sub-rows; each lane's track grows to fit its sub-rows. Cramped bars (under 10% wide) show one short caption line, and a hover tooltip on `build · 31s` shows the full details (`gpt-5.3-codex-high · Implement the plan`, `146,688 / 272,000 ctx`). `open_pr → PR #214` on `router` is past left 72%, so its caption extends left from the marker, inside the track edge. `router`, `planner`, `verifiers` and `reviewer` stay 1 row (48px) tall. The Steps table moves down below the taller Timeline card. Updated for FAC-238: a compact worktree strip sits between the six tiles and the Timeline card (state 1, worktree present and `ui.dev_server` configured). It has two rows: `WORKTREE` with the path `~/.cache/factory/worktrees/example-frontend/run_0001` in a code chip and a `Copy` button, and `RUN APP` with the command `cd ~/.cache/factory/worktrees/example-frontend/run_0001 && npm run dev`, a `Copy` button and the `http://localhost:5173 ↗` link chip. The Timeline card and the Steps table move down below the strip. 1440 × 1647. |
| `02a-worktree-no-dev-server.png` | FAC-238 state 2, dark theme: the worktree strip alone when the worktree is present and `ui.dev_server` is not configured. One row: `WORKTREE`, the path `~/.cache/factory/worktrees/example-frontend/run_0001` and a `Copy` button. No `RUN APP` row. Built (FAC-237). The page shows the stored path, not a `~` rewrite. 1440 × 120. |
| `02b-worktree-missing.png` | FAC-238 state 3, dark theme: the worktree strip alone when the worktree was removed or is missing on disk. One row: `WORKTREE`, the historical path `~/.cache/factory/worktrees/example-frontend/run_0001` in muted text, and an amber `removed` badge. No `Copy` button and no `RUN APP` row. Built (FAC-237). 1440 × 120. |
| `02c-worktree-light.png` | FAC-238 in the light theme (`07-run-list-light` tokens): the same worktree strip in its three states, stacked. Top: worktree present with `ui.dev_server` configured (path and command with `Copy` buttons, `http://localhost:5173 ↗`). Middle: worktree present, no `ui.dev_server`. Bottom: worktree removed, muted historical path and amber `removed` badge. Built (FAC-237). 1440 × 308. |
| `03-step-detail.png` | Step detail (FE-145 `fix-1`): request and exact prompt (`prompts/fix-1.md`), outputs, plan slice, time, cost, token split, context window, worker process, identifiers. The step page is FAC-109. The steps-table link and an omitted attempt are FAC-113. The rest of the frame is not a filed AC. |
| `04-gate-evidence-mockup-check.png` | Gate evidence (FE-147, gate round 3) on the `Gates & verifiers` run tab: gates with command, exit code, check row and log path; verifiers with check rows; a failed check and `inspected_nothing` as different states; the AC-to-test map. The tables and the two states are built (FAC-111). Rounds and the duration column are built as on 29a (FAC-351). The mockup-vs-UI panel stays later (FR-25, M4). |
| `05-live-run.png` | Live run (FE-148): the same page as 02 while a step runs, with the FAC-108 process row, an open bar for the running step and the event log. Live chip, cap lines and the `now` line are tagged **later**. |
| `06-broken-events-gaps.png` | A run with gaps (FE-131): `steps.build.ended_at`, `events.4131.payload`, `events.4127.step`, a DB-vs-files mismatch and a missing prompt (`prompts/fix-1.md is not in the run folder.`). The page stays up and names every gap. Not built yet (INS-11). |
| `07-run-list-light.png` | The run list in the light theme. |
| `08-status-tokens.png` | The approved status, check-state, lane, tier, cost-label and link tokens. |
| `09-run-detail-event-log.png` | Event log tab (FAC-182), `/runs/<run_id>/events`, on a sample run (FE-123, `run_0001`) with its 36 events: role chips, step and type filters, follow newest, newest first. Built (FAC-183): a row opens inline to its payload JSON (`run_stop` 274, `write_scope` 258, `plan_contract` 251, `route` 244), a malformed-payload sample that opens the frame 06 raw panel, and an empty state for filters that match nothing. **Proposed:** a `review · changes_requested` sample. |
| `10-step-detail-plan.png` | Step detail for the `plan` step (FE-123, `plan`), FAC-184. The Outputs card is built (FAC-185). It reads `plan.md · approvals`: the plan check (`2 ACs`, `2 tests · 0 manual checks`, a link to the Plan slice), the short `plan_hash`, and the approval line `approved · next: factory run FE-123` with the approver and `approved_at`. Two small states sit under it: `awaiting approval` and `plan changed since approval`. No diff and no review findings. The sample has 2 ACs, the owner's decision. The `PLAN.MD` viewer is built (FAC-220, `ui/views/step-detail/plan-viewer.tsx`). Below `DIFF · FINDINGS` it renders the full `plan.md`: the front matter (`allowed_paths`, `deny_paths`, `ac_checks`, `open_questions`) as a YAML code block, then the body with headings (`Goal`, `Approach`, `Steps`), a paragraph, a bullet list and inline code. The viewer header shows `Rendered from plan.md · read-only · sha256 9f2c1a7e… · 142 lines · 6.8 KB` and a `Rendered · Raw` toggle (Rendered is the default). A long plan is cut at a preview height: the text fades out and a `Show full plan (142 lines) ↓` bar expands it. The Plan slice table moves below the viewer. The FE-123 prose, the 142 line count, and the hash are sample data. 1440 × 2133. |
| `11-step-detail-review.png` | Step detail for the `review-1` step (FE-123), FAC-184. Built (FAC-267): the Outputs card reads `review event · review.md` and shows the verdict (`changes_requested`), the findings of this review step only (count, severity `blocking` or `minor`, finding, file:line), the link `→ review-fix-1`, and no diff. A small `approved` state shows findings `none` and fix step `none`. The Plan slice shows the same 2 ACs as frame 10. |
| `12-step-detail-conversation.png` | Step detail for the `build` step (FE-123, a single `attempt 1 · done` attempt chip in the frame 03 style), FAC-206. **Proposed:** an `Overview · Conversation` tab row under the WHY IT RAN callout. Overview is the page as on frames 03/10. Conversation shows the step's redacted `stream-json` log (`conversations/build.ndjson`). It has filter chips (`all 24`, `agent 8`, `tools 13`, `errors 0`), `[REDACTED] secrets: 0` and `Expand all tools ↓`. Below that is a timeline of turns: the prompt (excerpt of `prompts/build.md`, linked to Overview), the `system` init line, agent text, collapsed tool calls (`readToolCall`, `grepToolCall`, `shellToolCall`), one expanded tool call (`editToolCall`, with the DIFF from its completed result and RESULT), a dashed `14 more events` group, and the green `RESULT · DONE` final response. Every event has its own timestamp. The right rail is as on frame 03. 1440 × 1500. |
| `03a-outputs-no-changes.png` | **Proposed:** Outputs block of a builder step that changed nothing: `no changes in this step`. The note reads `evidence/diff.patch`. Natural width 904 px. |
| `03b-outputs-running.png` | **Proposed:** Outputs block of a running step: `outputs pending`. The note reads `evidence/diff.patch`. Natural width 904 px. |
| `03c-outputs-stopped.png` | **Proposed:** Outputs block of a stopped build step, instead of outputs: `needs_human` with the stored `exit_reason` `exit_nonzero`, `NEXT` as `–`, and `NEXT COMMAND`. The owner's decision: `exit_nonzero`, and `–` for `NEXT`. Natural width 904 px. |
| `10a-plan-viewer-changed.png` | Built (FAC-220). Outputs block of the `plan` step after `plan.md` changed since approval. The PlanCard summary stays, with `PLAN HASH` `sha256 b71d04c3…` and the amber `plan changed since approval` badge (`approved sha256 9f2c1a7e… · plan.md now sha256 b71d04c3…`). Under it an amber `HASH MISMATCH` callout says the rendered plan is the file on disk now, not the approved version. The viewer header reads `Rendered from plan.md on disk · … · sha256 b71d04c3… · 147 lines · 7.1 KB` and shows the rendered body with the same fade and `Show full plan (147 lines) ↓`. The 147 line count and the hashes are sample data. Natural width 904 px (904 × 1110). |
| `10b-plan-viewer-missing.png` | Built (FAC-220). Outputs block of a `plan` step that failed before writing `plan.md`, or whose `plan.md` cannot be read. The PlanCard shows its gap line `plan.md`, and `APPROVAL` reads `awaiting approval · no approval yet`. The `PLAN.MD` section (`plan.md · not found`) is a dashed empty panel in the 12c style: `∅`, `No plan.md to show`, why, and `The prompt is still here: prompts/plan.md → Request and prompt`. Below, a running variant shows the FAC-186 `outputs pending` state (`running since 11:02:10 · plan.md is written when the step ends`) with `PLAN.MD pending`. The FE-123 prose is sample data. Natural width 904 px (904 × 600). |
| `12a-conversation-live.png` | **Proposed:** Conversation tab of a running step, scrolled up. It shows `live · streaming` with a green dot, `17 events so far`, the amber `auto-scroll paused` badge, agent text still streaming (cyan caret), and a running `shellToolCall` shown collapsed with a spinner and `running · 4.2s`, and no output lines. Newer events fade under a cyan `↓ Jump to latest · 3 new events` pill. Natural width 904 px (904 × 622). |
| `12b-conversation-stopped.png` | **Proposed:** Conversation tab of a stopped `build` step. It shows the partial log (`↑ 9 earlier events`), the last tool call marked `killed at cap`, and a closing amber banner `STOPPED · END OF CAPTURED STREAM`: STOP REASON `timeout` (`exit_reason timeout · 30 min cap for flow A`), LOG `kept up to the stop · no result event`, NEXT COMMAND `factory resume FE-123`. A `needs_human` stop uses the same banner in red. Natural width 904 px (904 × 532). |
| `12c-conversation-empty.png` | **Proposed:** Conversation tab of an older run (`run_0001`) with no log: `No conversation log recorded for this step`, why (the run predates capture, or the log is not in the run folder), and a pointer `prompts/build.md · 3.4 KB → Overview`. Natural width 904 px (904 × 348). |
| `13-step-detail-screenshots.png` | Step detail for the `build` step (FE-123, `attempt 1 · done` and `attempt 2 · done` chips, attempt 2 selected), FAC-208. **Proposed:** a third tab `Screenshots 5` beside `Overview · Conversation`, active here. Attempt chips in the frame 03 style switch the attempt (`attempt 1 · 2`, `attempt 2 · 5`), because each attempt keeps its own screenshots (`evidence/screenshots/build/`, `build-2/`). The card shows the 5 screenshots of attempt 2 (`01.png` … `05.png`) as an ordered trail, oldest first, 3 per row, joined by `→` and `↓`. Each tile shows the sequence badge, filename, capture time, `1440×900` and file size. The thumbnails are the full-res PNGs scaled by the browser (CSS); clicking one opens the full-res viewer (13a). The right rail is as on frame 03. 1440 × 1282. |
| `13a-screenshots-expanded.png` | **Proposed (FAC-208):** full-res viewer over the dimmed Screenshots tab. The toolbar shows `03.png`, `#3 of attempt 2 · build-2`, a `Fit · 1:1` zoom toggle (`Fit` selected), `← Prev`, `3 of 5`, `Next →` and close. `‹` / `›` buttons sit at the sides of the image. Below the image: FILE `evidence/screenshots/build-2/03.png`, CAPTURED, SIZE `1440×900 · 521 KB`, MODE `read-only · PNG as saved`. `←` `→` step through the attempt, `Esc` closes. 1440 × 1000. |
| `13b-screenshots-running.png` | **Proposed (FAC-208):** Screenshots tab of a running `build` step: `live · capturing`, `3 captured so far`, and a dashed `waiting for 04.png` slot for the next capture. Below, the same tab after a timeout: the partial trail `01.png` … `03.png` stays, `04.png · 05.png not captured`, and an amber banner `STOPPED · PARTIAL SCREENSHOT TRAIL` (STOP REASON `timeout`, `exit_reason timeout · 30 min cap for flow A`; SCREENSHOTS `3 kept up to the stop`). Natural width 904 px (904 × 794). |
| `13c-screenshots-empty.png` | **Proposed (FAC-208):** neutral empty states in the 12c style. A `build` step that did not use the browser: `No screenshots saved for this step`, with `The conversation is still here: conversations/build.ndjson → Conversation`. Natural width 904 px (904 × 348). |
| `13d-step-detail-overview-strip.png` | **Proposed (FAC-208):** Overview tab of the same `build` step (attempt 2). Under Request and prompt and Outputs, a `Screenshots` section shows the 3 most recent screenshots (`03.png`, `04.png`, `05.png`) as compact thumbnails with filename and capture time, `3 most recent of 5 · attempt 2`, and `View all 5 →`, which opens the Screenshots tab. The right rail is as on frame 03. 1440 × 1276. |
| `14-run-list-flow-c-states.png` | Run list (FAC-263, Flow C paused-run view), same layout as frame 01. Three Flow C rows: FE-123 `awaiting_mockup_approval` (`paused · 0 tokens · FE-123 v1`), FE-142 `changes_requested` (`revising mockup · next version v2`) and FE-139 `approved` (`mockup v2 approved · ready for plan`), beside the Flow A, E, F and H rows. The FLOW filter chips read `All 10`, `A 4`, `C 3`, `E 1`, `F 1`, `H 1`. 1440 × 1500. |
| `15-run-detail-flow-c-awaiting-mockup-approval.png` | Run detail for a paused Flow C run (FE-123, `run_0001`, `example-frontend`) in `awaiting_mockup_approval`, FAC-263. The tab bar is Timeline, **Refinement** (active), Gates & verifiers and Event log. The Refinement tab shows the header and six tiles, a pause strip (`awaiting_mockup_approval · 0 tokens`) with the read-only resume hints `factory resume FE-123 --approve` and `factory resume FE-123 --changes`, the 3 pending batched questions with recommended defaults, `decisions.md` with `file:line` citations beside `refined-acs.md`, and the mockup card with saved version `FE-123 v1`, 3 PNG previews and the file list. No approve or changes controls. 1440 × 1432. |
| `16-run-detail-flow-c-changes-requested.png` | The same Flow C run detail on the Refinement tab in `changes_requested` (`revising to v2`), FAC-263. The strip shows the owner's note `make the empty-state text larger`, the questions and decisions are marked answered, and the mockup card shows saved version `FE-123 v2` (`revised after changes`). No approve or changes controls. 1440 × 1432. |
| `17-step-detail-filter.png` | Step detail for the Flow F `filter-1` step (FE-123, role `filter`, status `done`, model `grok-4.6`), FAC-270. The tab row is `Overview` (active) and `Conversation 4`. The Overview tab shows the Outputs card built from the `review_filter` event: a summary strip (`3 findings checked · 1 keep · 1 low confidence · 1 drop`) with the links `From review-1` and `Final review.md →`, then one card per finding with its decision badge (`keep`, `low_confidence`, `drop`), severity pill, `file:line` chip, the original finding text (struck through when dropped) and the filter's one-sentence `REASON`. 1440 × 1381. |
| `18-run-detail-flow-f-review.png` | Run detail for a passed Flow F run (FE-123, `run_0001`, `example-frontend`, PR #42) on the `Review` tab, FAC-270. The tab bar keeps `Gates & verifiers` and reads Timeline, Gates & verifiers, **Review** (active) and Event log. The tab shows a `review.md` action bar (`Rendered` / `Raw` toggle, `Copy review.md`, the note `Draft only — nothing was posted to the pull request.`) and the rendered `review.md`: the heading `Review draft: https://github.com/example-org/example-frontend/pull/42`, ticket, head, suggested verdict `request changes`, Acceptance criteria, Gates, Findings (dropped findings left out, `low_confidence` marked `(low confidence)`), the draft footer, and the link `1 finding dropped by filter-1 →`. 1440 × 1116. |
| `19-run-detail-flow-c-approved.png` | The same Flow C run detail (FE-123, `run_0001`, `example-frontend`) on the Refinement tab in `approved`, FAC-294. The header badge reads `approved` and `mockup v2 approved · ready for plan`. The strip shows `STATE` `approved · FE-123 v2` with `approved by user with cli`, and `NEXT` `factory plan FE-123` (`Read-only hint · run this in the terminal`). The Questions card reads `3 · answered · recommended answers accepted on approval`, and each of the 3 questions is marked `Accepted recommended: …`. `decisions.md` shows `question 1 · accepted` (`accepted · recommended`), and the mockup card shows saved version `FE-123 v2` (`3 PNG · approved`). No approve or changes controls. 1440 × 1432. |
| `20-step-detail-grill.png` | Step detail for the Flow C `grill` step (FE-123, role `planner`, status `done`, model `gpt-5.3-codex-high`), FAC-294. The attempt chips read `attempt 1 · failed` and `attempt 2 · done` (`attempt 1 was sent back once by the citation check`). The tab row is `Overview` (active) and `Conversation 6`. The Outputs card reads `grill.json` (`3 answered from the repo · 1 You Decide · 3 open questions · 4 criteria`) with the link `Refinement tab →`, and shows the `Citation check` summary (`passed`, sent the reply back once, passed on attempt 2), `Answered from the repo` (3 answers, each with a `file:line` chip), `You Decide` (1 default from repo precedent, reversible), `Open questions` (3, each with a recommended answer) and `Criteria` (`AC-1`–`AC-4` from `refined-acs.md`). 1440 × 2376. |
| `21-step-detail-mockup-fix.png` | Step detail for the Flow C `mockup-v2-fix1` step (FE-123, role `planner`, status `done`), FAC-294. The attempt chip reads `attempt 1 · done` (`a fix drawing is its own step (mockup-v2 → mockup-v2-fix1)`). The tab row is `Overview` (active), `Conversation 5` and `Mockups 5`, following the frame 13d pattern. The Outputs card reads `mockup_exported event` (`saved version FE-123 v2 · 5 PNG · overlap check passed`) with the link `Refinement tab →`, and shows the `Answering` card (the note `make the empty-state text larger` from `factory resume FE-123 --changes --note "…"`, `open FigCraft comments: 0`, and the `mockup-v2` overlap that this fix step redrew) and the `Overlap check` card (`passed · 0 overlapping layers in 5 frames`). The `PNG exports` section shows a preview strip of 3 thumbnails, `3 of 5 · version FE-123 v2`, and `View all 5 →`, which opens the Mockups tab. 1440 × 1655. |
| `21a-step-detail-mockup-gallery.png` | The same `mockup-v2-fix1` step on the dedicated `Mockups 5` tab (`?tab=mockups`), FAC-294, following the frame 13 Screenshots gallery. The gallery header reads `version FE-123 v2 · 5 frames · click a mockup to open it full-res` and shows all 5 exported PNGs (`empty.png`, `list.png`, `error.png`, `loading.png`, `filter-empty.png`) in a wrapping 3-column grid; clicking one opens it full-res. The footer reads `runs/run_0001/mockup/ · 5 PNGs · full-res PNG`. 1440 × 1282. |
| `22a-run-list-loading.png` | Run list loading (FAC-266), dark theme. Same 56 px navbar as frame 01, with the 28 px `idle` automaton head (`design/automaton/idle.svg` cropped to the head, no enclosing box) in place of the cyan hex icon. The canvas is the edge-to-edge `#07080B` grid and cyan/violet glows. A centered two-stage Mini Conveyor (`design/automaton/loading/conveyor-loading.svg`, transparent background, no outer card) sits above the monospace label `loading runs...`. 1440 × 1500. |
| `22b-run-list-gate-scan-sweep.png` | Gate Scan Handoff mid-transition (FAC-266), about 450–500 ms. The 56 px navbar stays static. A glowing cyan scan plane (`#3DF5FF`) sweeps left to right across the content area, revealing the frame 01 Runs screen on the left and wiping the conveyor loading view on the right. 1440 × 1500. |
| `22c-run-list-revealed.png` | The full frame 01 Runs screen after the handoff (FAC-266), with the 28 px `idle` automaton head in the navbar. 1440 × 1500. |
| `23a-step-detail-explore-finished.png` | Built (FAC-337), drawn in FAC-332: `explore-1` step detail, finished state. Shows `explorer` role badge, `done` status, `WHY IT RAN`, usage-vs-limits strip (`6 / 10` rounds, `2m 18s / 5m 00s`, `$0.21 / $0.50`), all four advisory AC verdicts (`seen`, `broken`, `not seen`, `not checkable`) with notes, a Recording card under the usage strip with an inline read-only video player for `explore/video.webm` (play/pause, scrubber with round markers, time, speed; no download or write controls) showing the `example-frontend` todo app with the Completed filter, paused mid-playback at `1:04 / 2:18`, actions from `explore/steps.json` grouped by attempt and round, each with a timestamp chip, with `round 3 · 1:04` highlighted as the round now playing, read-only recorded files (`explore/steps.json`, `explore/trace.zip`, `explore/video.webm`), and right-column time, cost, tokens, explorer config, process and identifiers cards. 1440 × 2060. |
| `23b-step-detail-explore-limit-reached.png` | Built (FAC-337), drawn in FAC-332: `explore-1` step detail, limit reached state. Amber state banner names the hit limit (`explorer.rounds` `10 / 10`, with a `LIMIT HIT` badge on the rounds tile). Separates `CHECKED BEFORE LIMIT · 2` (`seen` and genuine `not seen`) from `NOT CHECKED · LIMIT REACHED · 2` rendered as greyed dashed cards with `not checked · limit` pills and `not seen: limit reached` event tags so a limit stop cannot be confused with a genuine `not seen` verdict. The Recording card shows the player paused at `0:00 / 3:42`, and each action row has a timestamp chip. 1440 × 2200. |
| `23c-step-detail-explore-skipped.png` | Built (FAC-337), drawn in FAC-332: `explore-1` step detail, skipped state. Slate state banner gives the exact skip reason (`The run has no mockup and no changed file matches ui.paths.`) and notes the other skip triggers (`no ui block`, `--skip-explorer`). Usage tiles at `0`, empty verdicts/actions/files cards, and `not started` process metadata. 1440 × 1332. |
| `23d-step-detail-explore-waiting-login.png` | Built (FAC-337), drawn in FAC-332: `explore-1` step detail, waiting-for-login state (`needs_human`, `login_wait`). Amber banner shows the sign-in URL and read-only CLI instructions (`factory resume FE-123` or `--skip-explorer`, no interactive write controls). Keeps `AC-1` (`seen`) checked before login and shows `AC-2`–`AC-4` as `pending · login` dashed cards, with partial actions and recordings saved in `explore/steps.json`. The Recording card plays the partial recording up to the login page (`0:00 / 1:14`), and each action row has a timestamp chip. 1440 × 2178. |
| `23e-step-detail-explore-failed.png` | Built (FAC-337), drawn in FAC-332: `explore-1` step detail, failed state (`needs_human`, `malformed`). Shows `attempt 1 · failed` and `attempt 2 · failed`, red state banner with read-only CLI resume/skip instructions, 1 saved verdict (`AC-1`) plus 3 `unverified` dashed cards (`AC-2`–`AC-4`), actions grouped across both attempts, each with a timestamp chip, and recorded traces/videos for both `explore/` and `explore/attempt-2/`. The Recording card shows the attempt 2 recording (`explore/attempt-2/video.webm`, `0:00 / 0:26`) with read-only attempt tabs `attempt 1 · 0:36` and `attempt 2 · 0:26`. 1440 × 2378. |
| `23f-step-detail-explore-no-video.png` | Built (FAC-337), drawn in FAC-332: `explore-1` step detail, finished state when ffmpeg is not installed, so no video was recorded. The Recording card shows a muted dashed row `no video (ffmpeg not installed)` and lists `explore/trace.zip`. Recorded files repeats the muted row in place of `explore/video.webm`. No timestamp chips, because there is no video to jump in. 1440 × 1696. |
| `24a-run-detail-flow-a-live.png` | Run detail `Flow` tab: live Flow A run in `reviewing` (step `review-1` highlighted cyan), done phases ticked green, `fix 1/2` dashed loop used in `gating`, not-reached steps dimmed. 1440 × 1180. |
| `24b-run-detail-flow-e-stopped.png` | Run detail `Flow` tab: stopped Flow E run with `cannot_reproduce` (exit 1) in `reproducing` highlighted amber after `retry 3/3` attempts, read-only stop banner with CLI next action, later phases dimmed. 1440 × 1160. |
| `24c-run-detail-flow-popover.png` | Run detail `Timeline` tab with the read-only `flow A · T1` header badge popover open: compact 9-phase horizontal strip (current phase `reviewing` highlighted cyan) and a `View full flow →` link to the `Flow` tab. 1440 × 1040. |
| `24d-run-detail-router-refused.png` | Run detail `Flow` tab for a refused run (`label:flow-b+tier:T1`): 10-step router decision ladder with steps 1–6 ticked green, step 7 highlighted red with rule and CLI next action, steps 8–10 dimmed, plus right-hand Route event and `run_stop` panels. 1440 × 1120. |
| `25a-run-detail-parts-passed.png` | FAC-331: run detail of a passed run with three plan parts. The Steps table has a row per part with its time, cost, state, pull request and fix loops, then its steps, then `Whole ticket`. The header links three pull requests. The first one is merged, so `merged` stands next to it (FAC-360). 1440 × 1804. |
| `25b-run-detail-parts-building.png` | The same run while it builds part 2: the header says `part 2 of 3`, part 3 is `pending`, and there is no pull request. 1440 × 1444. |
| `25c-run-detail-parts-failed.png` | A run that failed in part 3: two parts done, one failed, no pull request links. 1440 × 1768. |
| `25d-run-list-pr-count.png` | Run list: `3 PRs` on the card of a run with three pull requests, and its fix loops without a cap. 1440 × 620. |
| `26a-run-detail-flow-parts-passed.png` | FAC-356: the `Flow` tab of a passed run with three plan parts, with part 1 opened (`?part=1`). A tile per part has its time, cost and pull request. All three are merged, so each says `merged` and `Owner merges PR` is done (FAC-360). The line above Build, Gates and Review names the part that is shown. 1440 × 1301. |
| `26b-run-detail-flow-parts-building.png` | The same run while it builds part 2: the page opens on part 2, and part 3 is `not started` and cannot be opened. 1440 × 1287. |
| `26c-run-detail-flow-parts-paused.png` | The same run paused in the explorer (`needs_human`): every part is done, and `explore-1` is the stopped step. 1440 × 1394. |
| `27a-run-page-stopped.png` | FAC-344: the run page of a stopped run (FE-145, `needs_human` in `gating`). A next-action box between the header and the tiles says where the run stopped and why, links the log, and has `factory resume FE-145` with `Copy` and `Copy worktree path`. The tab bar is below the tiles. `Run details` in the header opens the sheet of 27b. 1440 × 1480. |
| `27b-run-page-details-sheet.png` | FAC-344: the same page with the `Run details` sheet open on the right: worktree path, run command with the app link, run, repo, base, config and plan values with `Copy`, and the process line. The build leaves out `moves to HEAD on resume`, because a resume no longer changes the saved base (FAC-354). 1440 × 900. |
| `27c-next-action-box-states.png` | FAC-344: the next-action box in `awaiting_approval`, `building` with its process gone, and three times `passed`: no merge saved yet, one of three pull requests merged, and merged (FAC-360). A run that builds normally has no box. 1440 × 926. |
| `28a-step-page-build.png` | FAC-350: the page of a finished `build` step. The outputs come first, with the review findings under the changed files, then the plan slice. `Request and prompt` is last and closed. 1440 × 1045. |
| `28b-step-page-review.png` | FAC-350: the page of `review-1`. The verdict is followed by a row per criterion, the unmet one first, then the findings and the fix step. 1440 × 1193. |
| `28c-step-page-failed.png` | FAC-350: the page of a failed `fix-2` step. The header says why it failed, and the outputs card has the stop reason and the next command. 1440 × 900. |
| `29a-gates-criteria-first.png` | FAC-351: `Gates & verifiers` with the acceptance criteria on top and a line that counts them. The result is the second column of the gates, each round has a heading, the newest first, and the failures come first in a round. 1440 × 1436. |

All frame PNGs are 1440 px wide at 1x, except the Outputs state variants (03a, 03b, 03c, 10a, 10b), the Conversation state variants (12a, 12b, 12c) and the Screenshots state variants (13b, 13c), which are 904 px wide. `00-overview.png` is 2760 × 1612.

## Edge cases (FAC-139)

Now-versus-suggested sketches for runs that make the timeline unreadable. They are not frames of `inspector.figcraft`. The built axis has no ticks between the ends, which is the owner's decision of 2026-12-07, so it does not draw the in-between ticks these sketches show.

| File | What it shows |
| --- | --- |
| `edge-cases/sketch-FE-123.png` | A 1m 48s timeout. The start label should match the end, and the end of the axis can say `timeout`. |
| `edge-cases/sketch-FAC-45.png` | A 16ms routing refusal. The route marker belongs on the left of a 0–1s axis, and the label says `· refused`. |
| `edge-cases/sketch-FAC-66.png` | A 24s plan whose `ended_at` is days later. The axis stops at the last event and the tail is a hatched strip. |

The muted dashed **`later`** tag marks a part of a frame that no filed acceptance criterion builds yet. Build it only when a ticket names it.

## Approved design decisions (2026-11-23, updated 2026-12-07)

1. **Status colours** (frame 08):
   - Phases (`preflight` … `opening_pr`): cyan with a live dot.
   - `awaiting_approval`: violet.
   - `passed`: green.
   - `needs_human`: red.
   - `breach`: solid red. It is the only solid badge.
   - `budget`, `timeout`, `cost_missing`, `cannot_reproduce`, `config_drift`: amber.
   - `refused`, `killed`, `interrupted`: neutral.
   - Step statuses: `pending` neutral, `running` cyan, `done` green, `failed` red.
   - Check states (FAC-111): `pass` green, `failed check` red, `inspected_nothing` amber. `inspected_nothing` is its own state.
2. **Timeline:** agent steps (planner, builder, reviewer) are cyan-tinted bars. A bar shows the step id, the model (builder and reviewer only), the purpose and the duration; the context line and `used / window` appear only when the step has a context window. Router, gates and verifiers are **point markers**, one per `route`, `gate`, `verifier` and `draft_pr` event, with no duration (FAC-135). Failures are red. Bars are not coloured per role. `preflight` is not drawn. A running step is an open bar that ends at the latest stored time. Dense marker clusters list their labels stacked next to the cluster (**Proposed**: the merged page does not stack them yet).
3. **Approval wait:** a violet band that takes a fixed **12% share of the axis** (FAC-135; 12% was a Proposed answer the owner accepted). The band reads `awaiting approval` and the wait (`4m 12s`); the timeline heading says `axis compressed`. While a run is still `awaiting_approval` the band is open and shows no time.
4. **Violet** means human or compare only: the approval wait, approval rows, the approver, and mockup diff regions. T2 tiers use amber.
5. **Dense tables:** 38–42 px rows, 12–12.5 px JetBrains Mono for values, numbers right-aligned.
6. **Themes:** dark is the default and light sits behind the toggle. In light, pending lanes use `border-strong`.
7. **Background:** the grid and glow sit only in the top 760 px. The noise texture from the site is not rendered in FigCraft.
8. **Links:** `inspector.port` defaults to `0`, so the OS picks a free port and `factory inspect` prints the bound URL (FAC-103 D2). The mockups show a sample bound port, `127.0.0.1:52817`. Browser routes (D3, D17, FAC-107 AC13, FAC-148):
   - `/runs?flow=<flow|all>&status=<status|all>`, the run list;
   - `/runs/<run_id>`, the run page. An unknown id shows `run not found`;
   - `/runs/<run_id>/steps/<step>/<attempt>`, and `/runs/<run_id>/steps/<step>` where a missing attempt is the latest (FAC-113);
   - **Proposed:** gate-round chips and `?tab=gates&round=` on frame 04. The tab itself is a button on `/runs/<run_id>` (FAC-111).
9. **Lanes:** six lanes (router, planner, builder, gates, verifiers, reviewer). The run-list strip labels them `router`, `planner`, `builder`, `gates`, `verify`, `review`, and each bar is `pending`, `running`, `done` or `failed`. A vision judge on verifiers is M4; `laneOf` has no vision-judge rule yet (D11).
10. **Cost labels:** cost is always labelled `reported` or `est.` (or `reported + est.`). A run cost with an unpriced usage event gets `≥` (`≥ $3.12 reported`). No recorded cost is `–`, never `$0.00`. The run-detail cost tile shows `$X reported + $Y est.` only when both sources exist. Tokens never get `≥`.
11. **Flow F:** on the run list the card title is the PR (`PR #213`, `titleOf`) and the ticket goes on the start line. The run detail header shows the ticket.
12. **Run page layout** (owner's decision, 2026-12-07): header and tiles, then the timeline, then the Steps table, stacked on one page. The tab bar is Timeline, Gates & verifiers, Event log and Flow (24a, FAC-335). Event log is `/runs/<run_id>/events`. The Steps label is not in the tab bar. The frame's Run label is not the page label.
13. **Gate rounds** (owner's decision, 2026-12-07): the chips on 04 are gate rounds (round 1, 2, 3): one pass of the gates, then the verifiers. There is no `verify` step. Fix loops are steps of their own (`fix-1`, `fix-2`), not attempts of `build`.
14. **Flow helper (24a–24d):** all four are built (FAC-335). It is a read-only, data-driven `FlowMap` component using CSS grid plus an SVG arrow layer, driven by one shared flow-definition module of phases and steps matching `src/` and the run event log, with no new dependency. The `Flow` tab sits next to `Timeline`, `Gates & verifiers`, and `Event log`; clicking the `flow X · TY` header badge opens the compact phase-only popover with a `View full flow →` link to the `Flow` tab.

## Tokens

These are copied from the design prototype's `assets/site.css`. rgba values are written as 8-digit hex (`#RRGGBBAA`).

| Token | Dark | Light |
| --- | --- | --- |
| bg | `#07080B` | `#F4F6FA` |
| bg-2 | `#0C0E13` | `#EAEDF3` |
| panel | `rgba(255,255,255,.035)` = `#FFFFFF09` | `rgba(255,255,255,.72)` = `#FFFFFFB8` |
| panel-2 | `rgba(255,255,255,.065)` = `#FFFFFF11` | `#FFFFFF` |
| border | `rgba(255,255,255,.10)` = `#FFFFFF1A` | `rgba(12,16,28,.13)` = `#0C101C21` |
| border-strong | `rgba(255,255,255,.20)` = `#FFFFFF33` | `rgba(12,16,28,.26)` = `#0C101C42` |
| text | `#EDEFF4` | `#0A0D14` |
| text-2 | `#B7BDCB` | `#2D3445` |
| muted | `#8F97AA` | `#566074` |
| accent | `#3DF5FF` | `#0098A8` |
| accent-ink | `#031417` | `#031417` |
| accent-text | `#3DF5FF` | `#00606B` |
| accent-soft | `rgba(61,245,255,.09)` = `#3DF5FF17` | `rgba(0,152,168,.09)` = `#0098A817` |
| accent-border | `rgba(61,245,255,.34)` = `#3DF5FF57` | `rgba(0,120,134,.45)` = `#00788673` |
| violet | `#8B5CFF` | `#6B3DE0` |
| violet-text | `#B9A4FF` | `#5A2FCB` |
| violet-soft | `rgba(139,92,255,.15)` = `#8B5CFF26` | `rgba(107,61,224,.09)` = `#6B3DE017` |
| violet-border | `rgba(139,92,255,.42)` = `#8B5CFF6B` | `rgba(107,61,224,.40)` = `#6B3DE066` |
| ok / ok-soft | `#4ADE9A` / `#4ADE9A1C` | `#0E7A46` / `#0E7A461A` |
| warn / warn-soft | `#F5C451` / `#F5C4511C` | `#855500` / `#B074001F` |
| err / err-soft | `#FF7A88` / `#FF7A881C` | `#B01E35` / `#B01E3517` |
| badge border (ok, warn, err) | the state colour at 40% (`…66`) | the state colour at 40% (`…66`) |
| code-bg | `#090B10` | `#EEF1F6` |
| code-text | `#D7DBE6` | `#1A2030` |
| syn comment / string / key / accent | `#7C8499` / `#9DF2C4` / `#B9A4FF` / `#3DF5FF` | `#5F687C` / `#0B6B3E` / `#5A2FCB` / `#00606B` |
| grid | `rgba(255,255,255,.04)` = `#FFFFFF0A`, 56 px | `rgba(12,16,28,.055)` = `#0C101C0E`, 56 px |
| glow-a / glow-b | `#3DF5FF21` / `#8B5CFF29` | `#00BECD29` / `#6B3DE021` |
| shadow | `0 24px 70px -28px rgba(0,0,0,.85)` | `0 22px 50px -26px rgba(20,30,60,.35)` |
| primary button | bg `#3DF5FF`, text `#031417` | the same |

Type, sizes and radii:
- **Fonts:** JetBrains Mono for keys, labels, numbers, code and badges. Inter for text.
- **Labels:** 11 px Medium uppercase, letter-spacing 0.08em, muted. Kicker: 12 px, 0.12em, accent-text.
- **Sizes:** page title 34 px Semi Bold; key title 28 px mono Bold; section 16 px Semi Bold; body 14–16 px; code 12.5 px with 20–21 px line height. Token stops: `micro` 11, `sm` 12, `mono` 12.5, `body` 14, `section` 16, `summary` 22, `metric` 28, `title` 34.
- **Spacing:** `xxs` 4, `xs` 6, `sm` 8, `md` 12, `lg` 16, `xl` 20, `xxl` 28.
- **Radii:** panels 16, cards and stat tiles 14, tables, code and callouts 12 (`table`), controls 10 (`control`), chips and inputs 8, small 6 (`sm`), badges full pill (24 px high, 22 px in tables, 21 px on gate and verifier results).
- **KPI tiles:** padding 14×16. The figure is 28 px JetBrains Mono. The subline is 12 px JetBrains Mono.
- **Tables:** header fill `panel-2`, cell padding 10×14, radius 12, header labels JetBrains Mono.
- **Filter chips:** JetBrains Mono 12.5, including the run-list `All` chip. The active chip uses `accent-text`. Attempt chips use the same type and active ink.
- **Empty, loading, and error:** frames 12c, 13c and 10b keep the shared empty panel. Frame 22a is the branded run-list loading screen. There is no frame for `could not load …`. Frame 06 stays the unbuilt gaps page.
- **Top bar:** 56 px, bg at 78%, 1 px bottom border. The nav has one item, `Runs`. Frames 22a–22c replace the cyan hex icon with the 28 px `idle` automaton head, 12 px before `factory`.
- **Gate Scan Handoff (FAC-266):** after load, a `#3DF5FF` vertical scan plane sweeps the content area left to right in about 450–500 ms. The navbar stays static. Frame 22b is the mid-sweep still.
- **Callouts:** 3 px left bar in the tone colour on its soft fill.
- **`later` tag:** 18 px pill, 10.5 px mono, muted text, dashed `border-strong` outline.

## What each frame matches

**Built at `f87ac79`** (the page should match these frames):
- **01 / 07 run list** (`ui/views/run-list/`): nav `Runs` only; tiles Active (`building · FE-148`), Need you (`approval N · needs_human N`), `N runs · 7 days`; status chips with counts; card subline `<step> #<attempt> · live`; cost figure with its label; one summed token figure; `fix loops <count>/<cap>` on every card whose flow has a cap (it counts only `loop` events of kind `fix`); footer with the bound address and no "default port".
- **02 run detail** (`ui/views/run-detail/`): header chips (flow, tier, status, repo, run id, base, config hash, draft PR; the plan hash appears only while `awaiting_approval`); six tiles (cost with label and the reported + est. split, wall-clock duration with `incl. <wait> approval wait`, tokens in, tokens out, `fix loops <n> / <cap>`, `<n> steps`); the timeline, including FAC-235 sub-row packing, short cramped captions and the hover tip; the Steps table with columns Step, Role, Model, Start, Duration, Cost, Tokens, Context (`used / window` or `–`), Status, Purpose, and a Σ row (`<n> steps`, wall-clock duration, total cost, total tokens, approver `operator · cli`). The worktree strip on this frame is built (FAC-237).
- **05 live run**: the 02 page while `building`, plus the FAC-108 process row (pid, step, start, command) and polling.

The event log is the `/runs/<run_id>/events` tab: role chips, step and type filters, follow newest, and a one-line detail from the payload. A row with a payload opens from its chevron to that JSON. A rejected payload opens the stored text. Filters that match nothing show `No events match these filters.` and `clear filters`. It is not under the steps table. The process strip stays on the timeline. The live chip, the cap lines, and the `now` line stay later.

**Built (FAC-185, FAC-220).** The FE-123 prose, the 142 and 147 line counts, and the hashes in frames 10, 10a and 10b are sample data.

- **10 plan step Outputs** (built, FAC-185): fields come from `plan.md`, `approvals` (`plan_hash`, `approver`, `approved_at`) and the run state (`awaiting_approval`). The "plan changed since approval" state compares the `approvals.plan_hash` with the current hash of `plan.md`.
- **10 plan.md viewer** (built, FAC-220, `ui/views/step-detail/plan-viewer.tsx`): the rendered `plan.md` body under the frame 10 `PlanCard`. The viewer is read-only. `Raw` shows the file text. `Show full plan` expands the body in place.
- **10a plan changed since approval** (built, FAC-220): the hash-mismatch badge stays, and the callout names both hashes. The body is the file on disk.
- **10b plan.md missing** (built, FAC-220): a neutral empty state, not an error. While the step runs, the Outputs block keeps the FAC-186 `outputs pending` state and the viewer reads `pending`.

**Not built yet** (the frames are the target for these stories): 06 gaps (INS-11). Frame 09 row payloads, the raw panel and the empty filter state are built (FAC-183). The `review · changes_requested` sample on 09 stays **Proposed**. The 03 deep link is FAC-113. The rest of frame 03 has no filed AC.

- **11 review step Outputs** (built, FAC-267): verdict and findings of one review step, with severity `blocking` or `minor`, and the `review-fix-<n>` step it caused. A missing severity, file, or line shows `not recorded`. No review event, or a malformed payload, shows the empty panel.
- **23a to 23f explorer step** (built, FAC-337, `ui/views/step-detail/explorer-*.tsx`): the page draws only what a run saves. Nothing stores `saved_session`, the dev server exit, the explorer process ids, the run cost cap beside this step, or limits for an explorer that never started, so those lines of the frames are left out. The title, the rail and the header spacing are the ones every step page uses.
- **03a / 03b / 03c** (**Proposed**, FAC-184): the design target for FAC-186. Empty and in-between states of the Outputs block: no changes, pending (running), and stopped with the stored `exit_reason`.
- **12 step detail · Conversation** (**Proposed**, FAC-206): the design target for FAC-205. A dedicated Conversation tab, so Outputs, PlanCard and Plan slice stay on Overview unchanged. Tool calls are collapsed by default. Long runs of events fold into a dashed `N more events` group. The read-only inspector has no input box or reply control. The attempt chips are the frame 03 attempt chips (`ui/views/step-detail/step-header.tsx`), and choosing an attempt picks `conversations/<step>.ndjson` or `<step>-<n>.ndjson` (`promptStem`). The redaction badge matches the prompt card on frame 03.
- **12a live** (**Proposed**, FAC-206): the design target for FAC-205. The green `live · streaming` dot is the same green as the `passed` status. When the operator scrolls up, auto-scroll pauses and the `Jump to latest` pill counts new events. At the bottom, new events append and the view follows.
- **12b stopped** (**Proposed**, FAC-206): the design target for FAC-205. The banner closes the captured stream. Its tone follows the status tokens on 08: `timeout` amber, `needs_human` red.
- **12c empty** (**Proposed**, FAC-206): the design target for FAC-205. A neutral empty state. It is not an error.
- **Tool names** on frames 12, 12a and 12b are the raw names Cursor CLI `stream-json` emits (`readToolCall`, `editToolCall`, `grepToolCall`, `shellToolCall`).
- **Live shell output:** `stream-json` does not stream a shell command's output while it runs. The output arrives only when the call completes, so a running `shellToolCall` shows its spinner, `running · <time>` and the command, with no output lines until it completes.
- The builder and fix layout of frame 03 stays as it is. It is the reference for FAC-188. `write_tests` (FAC-189) has no frame yet.

The stories FAC-185 to FAC-189 build on these frames. FAC-205 builds on frames 12–12c. Frames 13–13d are the screenshot viewer on a build step (FAC-219). The inspector serves them from the Screenshots tab and the Overview strip.

**Proposed for FAC-208** (drawn, not decided; companion persistence story FAC-207):
- **Both places:** the Overview tab gets a compact strip of the 3 most recent screenshots with `View all 5 →`; the dedicated `Screenshots` tab shows the full ordered trail of the selected attempt.
- **No thumbnails on disk:** thumbnails are the full-res PNGs scaled by the browser (CSS), so FAC-207 needs no server-side thumbnail generation for the MVP.
- **Attempts:** each attempt keeps its own screenshots folder, named by `promptStem` (`build/`, `build-2/`). The attempt chips are the frame 03 attempt chips.
- **Read-only:** the viewer has only view controls (`Fit · 1:1`, prev/next, close). There is no annotation, editing or approval.
- **Partial and empty states:** a running step shows the screenshots saved so far plus a pending slot. A stopped step keeps the partial trail and uses the amber `timeout` tone from frame 08. No screenshots is a neutral empty state, not an error, like 12c.

**Sample**, made up for the mockups: the synthetic tasks-page UI shown inside the screenshots (`01.png` unstyled → `05.png` polished), the screenshot count (5; attempt 1 has 2), the capture times, the file sizes (412 KB … 680 KB, 2.6 MB total).

**Later** (tagged in the frames, no filed AC): on 05 the live chip, the cost and wall-clock lines against the caps, and the `now` line; on 04 the mockup-vs-UI panel (FR-25, M4).

## Real data vs sample data

**Real**, from this repo at `f87ac79`:
- **Run statuses:** the 20 `runs.status` values and the legal phase order.
- **Step ids:** `plan`, `write_tests`, `build`, `fix-<n>`, `verify-fix-<n>`, `review-<n>`, `review-fix-<n>`. The Steps table lists worker steps only. `preflight`, `route`, gates and verifiers are events, not steps.
- **Derived purposes** when `steps.purpose` is null: `Write the plan`, `Write the frozen tests`, `Implement the plan`, `Fix gate failure <n>`, `Fix verifier failure <n>`, `Fix review findings <n>`, `Review the diff`. A stored purpose wins. **Proposed:** the wording (`purposeOf` marks it a shortcut).
- **Tables:** `steps` (step, attempt, role, model, purpose, status, exit_reason, input_hash, cli_session_id, started_at, ended_at); the `events` token and cost columns; `check_rows`; `processes` (pid, command, step, started_at, ended_at); `approvals` (plan_hash, approver, client, approved_at).
- **Event types on the timeline:** `route` (flow, tier), `gate` (command, exit code, log path; status `ok` or `failed`), `verifier` (`plan_conformance` or `ac_check`; `pass`, `fail` or `inspected_nothing`), `draft_pr` (`open_pr → PR #<n>`). An approval is an `approvals` row, never an event of type `approval`.
- **Gap names:** `events.<id>.payload`, `events.<id>.step`, `steps.<step>.ended_at`. The header always equals the sum; a usage row with no matching step is a gap and still counts.
- **Run folder:** `prompts/<step>.md`, `evidence/diff.patch`, `evidence/gates/<gate>-<n>.log`, `verify/`, `report.md`.
- **Gates:** the config keys `gates.lint`, `typecheck`, `test`, `build`, `e2e`, run in that order; the first failure ends the round.
- **Caps:** A $5/30 min, E $6/45 min, F and H $2/15 min; fix-loop cap 2 for A, E, F and H.
- **Models:** `gpt-5.3-codex-high` (planner, builder) and `claude-opus-5-5-high` (reviewer).
- **Formats:** clock words `2m 2s`, `18m 40s` (no zero padding); compact tokens `845.2k`, `61k`, `2.14M`.

**Sample**, made up for the mockups:
- Ticket keys and titles, run ids, PR numbers, every cost, token count, context number, time, pid and hash.
- The bound port `52817`, the approver `operator`, the repo `example-frontend`.
- The gate-round story on 04 and the gap list on 06.
- The FE-123 conversation text on frames 12–12c, the tool arguments, the event counts (24 / 17 / 11), the timestamps, and the file size `18.4 KB`. `run_0001` on frame 12c is the same sample run id as frame 09.
- The FE-123 `plan.md` text, the line counts (142 / 147), the file sizes (6.8 KB / 7.1 KB) and the hashes `9f2c1a7e…` and `b71d04c3…`.
- The synthetic tasks-page UI inside frames 13–13d (`01.png` unstyled → `05.png` polished), the screenshot count (5; attempt 1 has 2), the capture times, the file sizes (412 KB … 680 KB, 2.6 MB total).

**Proposed** (drawn, not decided):
- The `?tab=gates&round=<n>` route and the round chips on 04.
- `–` in the gate Duration column on 04 until FAC-136 stores gate durations.
- The `inspected_nothing` amber tone.
- The derived purpose wording.
- Stacked marker labels on dense gate clusters.

## Editing

The mockups are edited in `inspector.figcraft` with FigCraft (the app or its MCP server). PNGs are exported from that file. `00-overview.png` is composed from the eight frame PNGs. After a coordinate, type, or badge edit, follow [figcraft-mockup-overlap-check](../../.agents/skills/figcraft-mockup-overlap-check/SKILL.md) before re-exporting.

`.figcraft` and `.fig` files are zip archives. To keep git from diffing them as text, add these lines to `.gitattributes`:

```text
design/inspector/*.figcraft binary
design/inspector/*.fig binary
```

Frames 14–16 (FAC-263) were approved by the owner as FigCraft version `FAC-263 v2` (id `1a2b4f9e63c`) in `inspector.figcraft`. They are the design target for FAC-260.

Frames 17–18 (FAC-270) were approved by the owner in `inspector.figcraft`. They are the design target for FAC-271.

Frames 19, 20, 21 and 21a (FAC-294) were approved by the owner in `inspector.figcraft`.

Frames 22a, 22b and 22c (FAC-266) are the design target for the inspector loading screen, Gate Scan Handoff, and navbar automaton head. Runtime work is tracked separately.
