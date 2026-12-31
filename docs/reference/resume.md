---
title: factory resume
description: What factory resume does - the checkpoint rules, --from, --cap, the stored CLI session, the new base commit, crash recovery, the plan progress section, and the minutes raise.
---

# factory resume

`factory resume <ticket>` continues a stopped run of a ticket in its existing worktree. The code is `resumeRun` in `src/resume/resume-run.ts` and the command in `src/cli/resume.ts`. The command is a thin wrapper: it finds the repo and the run and calls `resumeRun`. See [The factory command](/reference/cli#factory-resume-ticket) for the arguments, output and error codes.

```sh
cd path/to/example-frontend
factory resume FE-123
factory resume FE-123 --from verify
factory resume FE-123 --skip-explorer
factory resume FE-123 --cap '+$2'
factory resume FE-123 --minutes +15
```

## Which run

The repo comes from the current folder, the same way as [`factory kill`](/reference/kill). The run is the one run of that repo and ticket that is not `passed`, `approved`, `refused`, `breach` or `abandoned`. After building, that includes `killed`, `interrupted`, `budget`, `timeout`, `needs_human` and `cost_missing`. A planning `timeout` with no `plan.md` is resumed with `--minutes +15` and re-runs the planner. A `factory revise` that stopped is resumed without a flag and waits for approval again. Any other stop that has not reached building is advertised as `factory abandon <ticket>`, then `factory plan <ticket>` (`factory plan <ticket> --replace` does both). A stop that left `preflight` or `routing` is refused as `plan_not_started`, the same as a run still sitting in those phases. A `passed`, `approved`, `refused`, `breach` or `abandoned` run is refused as `run_not_resumable` (exit 2). No run at all is `run_not_found`.

## What it does

All checks come first. Nothing is stopped, written or started when one of them refuses.

1. **One command at a time.** `claimRun` in `src/run-state/claim.ts` writes the pid and start time of this factory process to `runs/<runId>/owner.json`. `factory plan`, `run`, `revise`, `refine`, `review` and `resume --changes` do the same. When another factory process that claimed the run still lives, the resume is refused as `run_in_use` (exit 2). A claim ends with its process, so a crash leaves nothing to clean up. A run that you just killed is refused until its command has ended.
2. **Login.** When a [login window](#a-login) of the run is open, its login is saved first. Not with `--skip-explorer`.
3. **Leftover processes.** Process rows of the run that are still open get `Spawner.termTree`, then `Spawner.killTree` (the same walk as `factory kill`, including a process group whose recorded pid has already exited). `stopRunProcesses` ends those rows and removes the run's [Chrome profiles](/reference/kill#chrome-profiles). This is how a crashed orchestrator's worker is stopped; you do not need to run `factory kill` first. `killTree` stays SIGKILL, and resume code never calls `process.kill`. Then a step that a crash left in the middle is checked against its [write scope](/reference/write-scope#a-step-that-never-ended). A forbidden edit is put back, the run ends as `breach`, and no worker starts.
4. **Back to the phase the run left.** A stopped run goes back, through `transition`, to the phase it left, never to a later one. A run that was left in a phase stays in it. A later phase is entered only by finishing the steps before it.
5. **New base.** `runs.base_commit` is set to the current `HEAD` of the worktree recorded on this run's `worktree_created` event. That path lives under the cache root (D-39). A run started before the per-run folder still resumes from the `<repo>/<ticket>` path already on its event. The report and the inspector keep showing the commit the run started from. Commits you made in the worktree become the new base, and the next step starts with that commit as `HEAD`. No second worktree is created. A run with no recorded worktree, or a recorded folder that is gone, is refused as `worktree_missing`. The worktree is never removed.
6. **Plan hash.** `openPlanApproval(run).assertCurrent()` runs on every resume, including one that already reached `building`. A missing approval is `approval_missing`. A `plan.md` that no longer matches the approval is `plan_changed_since_approval`. Nothing is stopped or written. The progress section is outside the hash. A planning stop whose run folder has no `plan.md` skips this check: there is no plan to approve yet. So does a stopped revise, because nothing is built.
7. **Files free.** A stopped run holds no files, so the resume checks the plan's `allowed_paths` again. While a building run of the repo uses the same files it is refused as `worktree_overlap`, and beside two building runs as `worktree_busy` (exit 2). The run stays stopped, and you can resume it once the other one has finished. See [Worktrees](/reference/worktrees#concurrency-adr-007).
8. **The real pipeline.** The command re-enters at the phase the run left. A planning stop with no `plan.md` calls `runPlan` again with the protected globs saved in the run's context pack, not the current config ([Protected globs](/reference/plan-contract#protected-globs)), and, on a clean plan, stops at `awaiting_approval`. A planning stop that has a `plan.md` was a `factory revise` that did not finish. The run goes back to `awaiting_approval` and stops: no worker starts, `--from` is ignored, and neither `--minutes` nor `--cap` is needed. `plan.md` is the plan from before the revise, and an approval it had still counts. `reproducing`, `building` and `awaiting_approval` call `runBuild`: a bug that is already confirmed is not reproduced again, a recorded successful install is not run again, a done `write_tests` step is not run again, and the `build` step resumes the stored CLI session when the runtime can. `gating`, `verifying` and `reviewing` continue from that phase through to the draft pull request. The rounds go on from the fixes the run already had: after `verify-fix-1` or `review-fix-1` the gates and the verifiers run on that fix first, and the next review is `review-2`. A review step that is already `done` runs again, because its verdict is not kept for a resume. The one exception is a run whose last review approved and whose explorer had started after it: it [goes on in the explorer](#a-stop-in-the-explorer). A run already in `opening_pr` calls `runOpeningPr` directly. That is safe to repeat: with nothing left to commit it keeps the commit the run already made, the push of the same commit changes nothing, and a pull request that is already open for the branch is used. A clean resume returns the same opened-pull-request result as `factory run` and exits 0. A step that does not finish stops the run again. A `build` step that stops `needs_human` names the step, the model and the agent text. `next_command` stays `factory status <ticket>`. Flow A reaches `passed` only when an approving `review` event and a `draft_pr` event exist.

```mermaid
flowchart TD
  R["factory resume"] --> Pre["resumeRun"]
  Pre --> Ph{"phase left"}
  Ph -->|planning, no plan.md| Plan["runPlan"]
  Ph -->|planning, plan.md kept| Wait["awaiting_approval"]
  Plan --> Wait
  Ph -->|reproducing or building| B["runBuild"]
  Ph -->|gating or verifying| GV["runGating or runVerifying"]
  Ph -->|reviewing| Ap{"explorerStarted"}
  Ap -->|yes| Ex
  Ap -->|no| Fx{"earlier review-fix"}
  Ph -->|opening_pr| O["runOpeningPr"]
  B --> GV
  GV --> Rv["review-N"]
  Fx -->|yes| Re["recheckAfterFix"]
  Fx -->|no| Rv
  Re --> Rv
  Rv --> Ex["explore-1, or skipped"]
  Ex --> O
```

The diagram shows resume re-entering the real pipeline. A planning stop with no `plan.md` runs `runPlan` and waits for approval; one that has a `plan.md` waits for approval at once. A run whose explorer had started on the approved change skips the review. A review fix from before the stop is checked before the next review. A run already in `opening_pr` calls `runOpeningPr` directly, because `runReviewing` would move it back to `reviewing`. Flow A reaches `passed` only when an approving `review` event and a `draft_pr` event exist.

A `resumed` event carries `from`, `step`, `base_commit`, `cap_usd_effective`, `processes`, and `minutes_added`, in that order. `minutes_added` is the whole minutes just granted, or `null` when `--minutes` was omitted. The event is written only after the plan hash check passes.

## `--from <step>`

`--from` selects the phase the real pipeline enters. A step id is checked before a short name. `write_tests` enters `building` and runs `write_tests` and `build` again. `build` enters `building` and runs only `build` again. The phase `building` runs both. A `write_tests` that runs again this way replaces the saved hashes of its test files, so the new files are the frozen ones ([Write scope](/reference/write-scope#frozen-acceptance-tests)). A resume without it never does, and the reproduction test of flow E keeps its hash. Flow H has no `write_tests` step, so all three run only `build`. `explore` enters `reviewing` at the [explorer](#a-stop-in-the-explorer). `gate` or `gating`, `verify` or `verifying`, `review` or `reviewing`, and `opening_pr` enter that phase. `plan` names `planning`, which is behind a run that already left it, so it is `from_behind`. A fix or review step id, such as `fix-1` or `review-1`, is `step_unknown`. The refusal names the steps `write_tests`, `build` and `explore`, and the phases `reproducing`, `building`, `gating`, `verifying`, `reviewing` and `opening_pr`.

A run only goes forward: `--from` for a step in a phase the run already left is refused as `from_behind`. No backward move was added to `transition`, so to repeat an earlier phase, start from a run that stopped in or before it.

With several [plan parts](/reference/run-state#a-plan-with-several-parts-fac-329), a resume goes on in the part that stopped and does not repeat the parts that are committed. `--from` names a step or phase of that part, without the `p2-` prefix. `--from explore` and `--from opening_pr` are refused as `parts_unfinished` until the last part has an approved review. `--cap` and `--minutes` raise the caps of that part only. A run that stopped while it opened its pull requests opens [only the missing ones](/reference/review#a-stack-with-one-draft-per-plan-part-fac-330).

## A stop in the explorer

A stop in the [explorer](/reference/review#the-explorer) does not repeat the review. The resume reads the saved verdicts from `runs/<runId>/explore/steps.json` and goes on with the criteria that have none. When that file is missing or damaged, every criterion is checked again. The explorer gets its rounds, minutes and dollars afresh on each resume, so a run that stopped at one of these limits needs no other flag, unless the run's own cap has less than `explorer.usd` left. The next action then names a `--cap`. Each resume can spend them again; raise `explorer.usd`, `explorer.minutes` or `explorer.rounds` in the config for more at once. The run's own caps still hold.

- **`--from review`** or `--from reviewing` reviews again, then checks every criterion again. Use it when you changed the worktree after the stop: a plain resume does not review your edit. When that review is stopped before its verdict, the next plain resume starts it again.
- **`--from explore`** drops the saved verdicts and checks every criterion again, without a review. When the last review did not approve, it is refused as `review_not_approved`.
- **`--skip-explorer`** starts no dev server, browser or model for the explorer. Saved verdicts stay, each open criterion gets `not checkable` with the note `skipped by --skip-explorer`, and the draft pull request opens. On a run that stopped earlier, the build, gates and review run as usual. The flag counts for this resume only. A run that stopped at a cap still needs `--cap` or `--minutes` with it. It does not combine with `--from explore`, `--approve` or `--changes`.

### A login

When the explorer meets a login page, it checks the criteria that need no login, then the run stops `needs_human` with two processes left running: the dev server, which keeps `ui.port` taken, and a visible Chrome on that page. Log in there, leave the window open and run `factory resume <ticket>`. The resume saves the login, stops both processes and goes on at the first criterion without a verdict.

```mermaid
stateDiagram-v2
  reviewing --> needs_human: login asked, openLoginWindow
  needs_human --> reviewing: resume, readLoginWindow then stopRunProcesses
  needs_human --> needs_human: kill stops both processes
  needs_human --> abandoned: abandon stops both processes
  reviewing --> opening_pr: every criterion has a verdict, or --skip-explorer
```

The diagram shows the run around a login. The wait is a stop, so it does not count toward the time cap. No command keeps running.

- **Asked again.** The run stops the same way when the page is still there after the resume. When the window was closed, the machine restarted or you ran `factory kill`, the resume has no login to read, and opens a new window.
- **Saved login.** One per repo, in `<cacheRoot>/sessions/<repo>.json`, mode 0600. Later runs use it without a stop until the app refuses it. Delete the file to forget it.
- **Not saved.** A login in sessionStorage or IndexedDB, and one that the dev server keeps in memory, because the resume restarts the server. Such an app asks again after every resume. Use `--skip-explorer`.
- **Single sign-on.** The window may go to any site. The explorer stays on the origin of `ui.url`, and only the cookies and localStorage of that site are saved.
- **Use a test account.** The app runs code that the builder just wrote. While the window is open, other programs of your user can reach its debug port. A model CLI also runs as your user, and could read the saved login if its own permissions allow it.
- **Not recorded.** Nothing records the window. The login does not reach a prompt, the event log, `steps.json`, the trace or an argument. The trace can hold the full address, query included, of a page of the app that the explorer opened.
- **Files changed during the wait.** What the dev server writes then is not checked, and the draft pull request would commit it. So the resume stops again, also with `--skip-explorer` or `--from opening_pr`, and names the first ten. Review them with `--from review`, or put them back and run the same command again. This also counts edits you make, until the next review. When `git gc` removed the saved tree after some weeks, only `--from review` goes on. A file that git ignores does not count.
- **No window.** When Chrome cannot open one, for example without a display, nothing stays running. The stop gives the reason and the same two commands.

## `--cap +$N`

`--cap` is a plus sign and a dollar amount above zero, for example `+$2` or `+$0.50`. Use single quotes, `--cap '+$2'`, because `$` is special in a shell. Any other form (`2`, `$2`, `-$2`, `+$x`, `+2`) is refused as `cap_invalid`.

The amount is added to `runs.cap_usd_effective`, or becomes the cap when the run had none. `--cap` does not add minutes. Nothing raises the cap on its own. When the summed cost is already at or over the cap and `--cap` is missing (or too small), resume refuses as `cap_reached`, names the amount spent, and does not change the cap. The refusal and the stop itself name an amount that is enough: the overspend rounded up plus $1, and at least `+$2`. See [Caps and cost](/reference/caps).

## `--minutes +N`

`--minutes` is a plus sign and a whole number of minutes above zero, for example `+15`. `15`, `+15m`, `+15.5`, `+0`, and `+$2` are refused as `minutes_invalid`. The minutes are added to the flow's minutes, and every granted amount is stored on its `resumed` event and summed.

Wall-clock for the cap is `deps.now()` minus `runs.started_at`, minus every interval from a `run_status` event whose `to` is not a phase until the next `run_status` event whose `to` is a phase, minus every interval spent in `awaiting_approval` or `awaiting_mockup_approval`. `started_at` is not reset. A run that never stopped and never waited is still timed from `started_at`. `--cap` does not add minutes.

A `timeout` resume without `--minutes` is refused as `minutes_required` and changes nothing, except after a stopped revise. `--cap` does not satisfy it. A grant that would still leave the active time at or over the new cap is refused as `minutes_reached` and changes nothing; its next action names a larger `--minutes +N`.

## CLI session reuse

When an earlier attempt of a step stored a `cli_session_id`, the new attempt starts with `resumeSessionId` set to the latest stored id of that step. The `build` step uses the newest builder session (`latestBuilderSession`): a review fix, then a verify fix, then a gate fix, then the build. It is passed if the runtime reports `resume` in its capabilities. The Cursor and OpenCode adapters turn that into their resume flag. Nothing checks whether the CLI still has that session: that is a live check and is not part of this ticket.

## Crash recovery

After the factory process is killed with `kill -9` while a worker runs, the run is still in its phase, the worker may still be alive, and its process row is still open. Nothing else cleans that up, so `factory resume` does it (step 3), then redoes at most the step that was in progress; finished steps are not repeated. The crash test starts `factory resume` as a child process under a temp home with a fake worker blocked on a latch, kills that child only, and resumes.

Leftover cleanup is `stopRunProcesses`, the same walk as `factory kill`. It ends the stopped process rows. A descendant reparented during the SIGTERM grace is SIGKILL'd with the rest of the recorded pid's process group. A descendant that left the group with `setsid` is not. See [`factory kill`](/reference/kill).

## Plan progress

Resume writes a progress section into the run folder's `plan.md` (current step, done steps, last result). It is outside the approval hash. A planning retry with no `plan.md` skips that write, so resume does not invent a progress-only plan. A stopped revise skips it too. See [Run folder](/reference/run-folder#plan-progress).

## Errors

| Code | Exit | When |
| --- | --- | --- |
| `ticket_invalid` | 2 | The ticket is not a Jira key such as FE-123 |
| `checkout_invalid` | 2 | The folder is not inside a git checkout |
| `repo_config_missing` | 2 | No repo config matches the checkout |
| `run_not_found` | 2 | No running or stopped run for that repo and ticket |
| `run_not_resumable` | 2 | The run is `passed`, `approved`, `refused`, `breach` or `abandoned` |
| `refine_not_resumable` | 2 | A flow C run, without `--approve` or `--changes` |
| `not_awaiting_mockup_approval` | 2 | `--approve` or `--changes` on a flow C run that is not waiting |
| `changes_missing` | 2 | `--changes` with no text and, on flow C, no open comment |
| `figcraft_failed`, `figcraft_unavailable` | 1 | FigCraft could not be started or refused a call |
| `plan_not_started` | 2 | The run is still in `preflight` or `routing`, or in `planning` with no `plan.md`, or it stopped after leaving `preflight` or `routing`. Nothing was started. Abandon it, then plan again |
| `phase_unknown` | 2 | The event log does not say which phase the stop left. Nothing was started. Abandon it, then plan again |
| `step_unknown` | 2 | `--from` names an unknown step |
| `review_not_approved` | 2 | `--from explore`, and the last review did not approve the change |
| `parts_unfinished` | 2 | `--from explore` or `--from opening_pr`, and the last plan part has no approved review yet |
| `from_behind` | 2 | `--from` names a step in a phase the run already left |
| `cap_invalid` | 2 | `--cap` is not a plus sign and a dollar amount |
| `cap_reached` | 2 | The spend already reaches the dollar cap |
| `minutes_invalid` | 2 | `--minutes` is not a plus sign and a whole number of minutes above zero |
| `minutes_required` | 2 | The run is `timeout` and `--minutes` is missing. A stopped revise does not need it |
| `minutes_reached` | 2 | `--minutes` still leaves the active time at or over the new wall-clock cap |
| `worktree_missing` | 2 | The run's worktree is gone |
| `resume_breach` | 3 | The step that was interrupted had changed a file it may not. The edit is put back and the run is `breach` |
| `write_scope_record_invalid` | 2 | `write-scope.json` of the interrupted step cannot be read. The run stays stopped |
| `approval_missing` | 2 | The run is `awaiting_approval`, has no `approvals` row and no readable `plan.approved` |
| `plan_changed_since_approval` | 2 | The run has not reached building and its approval does not match the current `plan.md` |

## Mockup pause (flow C)

[`factory refine`](/reference/cli#factory-refine-ticket) ends in `awaiting_mockup_approval`. The wait is a status and a `mockup_pause` event in the event log: no process, timer, reminder or model call, and no time counted toward the cap. A ticket without UI waits the same way, for its decisions and criteria. The code is `src/run/mockup-approval.ts`.

```sh
factory resume FE-123 --approve
factory resume FE-123 --changes --note "Say that the list is empty"
```

```mermaid
flowchart LR
  R["refinePass in src/run/refine.ts"] --> P["mockup_pause, awaiting_mockup_approval"]
  P -->|"--approve"| A["approveMockup"]
  A --> F["set_properties devStatus readyForDev, save_file"]
  F --> D["mockup_approved, approved"]
  P -->|"--changes"| C["changeMockup"]
  C --> L["comment.list and --note"]
  L --> Q["changes_requested"]
  Q --> R
```

Approving ends the run. A change goes round the loop once more and pauses again.

- **`--approve [--client <name>]`** marks the exported frames `readyForDev` in `mockup.figcraft`, writes `mockup_approved` with the version id, the approver and the client (the event's `started_at` is the time), and moves the run to `approved`. It accepts the recommended answer of every open question. `next_command` is `factory plan <ticket>`. When FigCraft fails, nothing is recorded and the run still waits.
- **`--changes [--note <text>]`** reads the open comments of `mockup.figcraft` and the note, then runs one revision: the `grill` step again (`grill-v2`), which rewrites the three files, and for a ticket that has a mockup the drawing again (`mockup-v2`), saved as `<ticket> v2` with new exports. The comments it used are resolved in the same save. With no note and no open comment it is refused as `changes_missing`. A revision that stopped or crashed is repeated with the same command and the same note. There is no limit on the number of revisions besides the run's caps; `--cap` and `--minutes` raise them here.

Close `mockup.figcraft` in FigCraft, or save it, before either command: both open and save the file on disk. The approval names the exported version. A layer you edit by hand after the export is not in the PNG, and factory does not notice it.

Nothing is written to the ticket. A plain `factory resume`, or one with `--from`, is refused as `refine_not_resumable`.

## Aliases

`factory resume <ticket> --approve [--client <name>]` and `factory resume <ticket> --changes "<text>"` call the same code as [`factory approve` and `factory revise`](/reference/cli), except on a [flow C run](#mockup-pause-flow-c). `--note <text>` is the same as the text after `--changes`. They do not combine with `--from`, `--cap`, or `--minutes`. Message, `data`, rows and files are the same; only the envelope `command` is `resume`.

## Not covered

`factory run`, `plan`, `status` and `outcome`; the inspector; resuming a live Cursor, OpenCode or Copilot session (P-22).
