---
title: When things go wrong
description: How to read a stop, choose resume or a new run, and answer the refusals you will actually see.
---

# When things go wrong

Start with `factory status <ticket>`. It only reads. Under the table, a run that has a route prints a `Next:` line when the status has one. Follow that line. `interrupted` and `config_drift` do not store their own next line, and `factory status` does not show the route's approve line for them. There is no `factory preflight` command.

```mermaid
flowchart TD
  stop["A run that stopped"] --> status["factory status"]
  status --> open["still open: resume after building, or abandon then plan"]
  open --> passed["passed: review the draft"]
  passed --> done["refused, breach, or abandoned: factory run"]
```

The diagram is the choice after a stop. `passed` is not a new run. The other three final statuses free the slot, so `factory run` plans again. Every other stop still holds the slot. After building, resume continues it. Before building, abandon frees the slot and keeps the worktree, then plan again. A planning `timeout` with no `plan.md` still resumes with `--minutes +15`. A `factory revise` that stopped, for any reason, is not a planning stop in this sense: `factory resume <ticket>` puts the earlier plan back to `awaiting_approval` and builds nothing.

`factory kill <ticket>` is for a run that is still in a phase. It moves the run to `killed`, stops its worker, gate or dev server, and leaves the worktree. The `factory` command that was working on the run starts nothing more and opens no pull request. Ctrl-C in that command also stops what it started, but the run keeps its phase; continue it the same way, with `factory resume <ticket>` after building. After building, the next command is `factory resume <ticket>`. A kill before building names `factory abandon <ticket>`. A run that has already stopped is not killed again. When it stopped as `needs_human` with processes still running, those are stopped and it stays `needs_human`. `factory abandon <ticket>` ends the open run as `abandoned`, keeps the worktree, and frees the slot. The next command is `factory run <ticket>`. `--reason` is `style`, `tests`, `behaviour`, `scope`, `incomplete` or `superseded`. The default is `superseded`.

| Status | What you do |
| --- | --- |
| `needs_human` | After `factory refine`: the error says why; abandon and refine again. After `factory resume --changes`: run it again with the same note. Otherwise read `report.md`. After building, resume when a check failed and you want the same run to continue. Revise when the plan is what must change. A planning stop: abandon, then plan, or `factory plan <ticket> --replace`. |
| `budget` | After building, read `report.md` for this run, then `factory resume <ticket> --cap '+$2'`. During planning, abandon then plan. |
| `timeout` | `factory resume <ticket> --minutes +15`. Without `--minutes` the command is refused. If planning died and `plan.md` is missing, that resume runs the planner again. |
| `cost_missing` | Fix the model CLI's usage report or the `rate_table` entry. After building, resume. During planning, abandon then plan. |
| `config_drift` | Fix the named key, or restore the lockfile or script. If the run is still `awaiting_approval`, run `factory run <ticket>` again. If the status is `config_drift`, abandon it, then `factory plan <ticket>`. |
| `killed`, `interrupted` | After building, `factory resume <ticket>`. Before building, abandon then plan. |
| `refused`, `breach`, `abandoned` | Fix the cause, then `factory run <ticket>`. `breach` exits 3 and cannot be resumed. After a crash, do not edit a protected file before `factory resume`: factory cannot tell your edit from the agent's, puts it back and ends the run. |
| `cannot_reproduce` | A bug run that never saw its test fail. Read the attempts in `report.md` and `evidence/repro/`. Add the missing steps, data or expected result to the ticket, then `factory plan <ticket> --replace`. A resume does not add attempts. |

A refusal is exit 2 and the run often stays where it was.

`approval_missing` means you have not approved this plan. The next step is `factory approve <ticket>`. `plan_changed_since_approval` means `plan.md` no longer matches the approval. Approve the current file. `run_active` means this ticket already has an open run that is not waiting for approval. After building, the next command is `factory resume <ticket>`. A planning `timeout` with no `plan.md` names `factory resume <ticket> --minutes +15`. Any other stop that has not reached building names `factory abandon <ticket>`. `run_passed` means the draft pull request is already recorded. The message names the number. Do not start another run for that result.

`ticket_changed` means the summary, description, acceptance criteria, status or evidence file no longer match `ticket.json`. The message names the fields and says to re-plan. The run is still `awaiting_approval`, so it still holds the slot and `factory plan` is refused as `run_already_active`. Abandon first, then plan, or run `factory plan <ticket> --replace`. Resume would build the old snapshot. It does not re-read the ticket.

`run_in_use` means another `factory` command still works on this run. Nothing was started. Wait until it ends, or stop it with `factory kill <ticket>`, then run your command again.

`worktree_overlap` means another ticket of this repo is building and may change the same files. `worktree_busy` means two tickets are already building. Nothing was started. Wait until that ticket has finished, or stop it with `factory kill <ticket>`, then run your command again. A ticket whose `factory` command crashed still counts until you resume, kill or abandon it.

`revision_limit` means the two revises are used. The run is `needs_human` and nothing was revised. Read the plan you have, or abandon and start again. `inspect_port_busy` means the inspector port is taken. Nothing was written. Set `inspector.port` to `0`, or stop the other process. `plan_not_started` means resume was asked of a run still in `preflight` or `routing`, or in `planning` with no `plan.md`, or of a stop that left `preflight` or `routing`. Abandon it, then plan again.

A ticket is refused, before any worktree, when it needs refinement first (flow C: the acceptance criteria are empty or vague, a question is open, or a UI change has no approved mockup), when a chore has no acceptance criteria (that one is `needs_human`, not `refused`), when `risk_tiers` is empty, when the tier is T2, when it has the `epic` label (epics are not supported yet), or when the flow is not A, E or H. F is refused and the next action names `factory review`. H is refused above T0, and when the chore is a major bump, a runtime dependency or a new package. D and G are refused as well. The next action of a refinement refusal says what to change in the ticket, or to attach the mockup with `--mockup`. Node older than 22.13, or git older than 2.40, is refused before the command runs. `npm ci` asks for Node.js 22.18 because that is what `package.json` says.

`factory clean` is not how you repair a live run. It removes eligible worktrees when you run it: after the pull request merged, after an abandon, or after a breach or a refused run ended. There is no age wait. A run that is still in a phase is left alone. Run folders stay. It also saves which pull requests are merged, so the inspector can show it.

`route_deployed_only` means the ticket is a bug that needs a deployed app or another repository. The message names the signal. Attach what you saw with `factory plan <ticket> --replace --evidence <file>`, after you removed cookies, passwords and access tokens from it. Or handle it by hand and run `factory abandon <ticket>`, or remove the signal from the ticket and `factory plan <ticket> --replace` if it was wrong. The full list of signals is in the [router reference](/reference/router#deployed-only-bugs-fac-126).

`test_one_missing` means a bug run needs `gates.test_one` in the repo config. Set it, then `factory resume <ticket>`. `root_cause_missing` means the builder fixed a bug and twice did not say why it happened. `factory resume <ticket>` asks again.

`explore_stopped` with `needs_human` means the explorer could not check the app twice, for example because the port was taken. The review stays approved. Fix the cause, then `factory resume <ticket>`, which goes on with the criteria that are left. If you edited the worktree, use `factory resume <ticket> --from review`. To open the draft without the check, run `factory resume <ticket> --skip-explorer`.

The same code with "The explorer reached its limit" is not a failure either. `factory resume <ticket>` checks the criteria that are left, with the same limits once more. `factory resume <ticket> --skip-explorer` opens the draft without them.

The same code with "The app asks for a login" is not a failure. Log in with a test account in the Chrome window that Factory opened, leave it open, then `factory resume <ticket>`. If the app asks again after you logged in, it keeps its login where Factory cannot save it: in sessionStorage, in IndexedDB or in the memory of the dev server. Use `--skip-explorer` then. If the port is needed for something else, `factory kill <ticket>` stops the dev server and the window, and the next resume opens them again. When the stop names files that changed during the wait, the dev server or you wrote them: put them back, or use `--from review`. See [A login](/reference/resume#a-login).

Two limits are current, and they are not bugs to work around. Flow A or E at T0 or T1 can plan. Factory saves the prompt it sent and does not save the model's raw reply. `factory baseline` and `factory compare` are not commands.

Details: [The factory command](/reference/cli), [factory resume](/reference/resume), [factory kill](/reference/kill), [factory clean](/reference/clean).
