---
title: Run lifecycle
description: The statuses a factory run moves through, what each one means for you, and which command comes next.
---

# Run lifecycle

A run is one pass over one ticket. At any moment it has exactly one status: a phase while it works or waits for you, `passed` when it ends with a draft pull request, or a stop status when something needs you.

```mermaid
stateDiagram-v2
  [*] --> preflight
  preflight --> routing
  routing --> planning
  planning --> awaiting_approval
  awaiting_approval --> planning: factory revise
  awaiting_approval --> building: factory run, after factory approve, flow A or H
  awaiting_approval --> reproducing: factory run, after factory approve, flow E
  reproducing --> building
  building --> gating
  gating --> verifying
  verifying --> reviewing
  reviewing --> opening_pr
  opening_pr --> passed
  passed --> [*]
```

The diagram shows the happy path. Any phase can also end in a stop status. `factory run` on a ticket with no run follows `factory plan` and stops at `awaiting_approval`.

## Phases

| Status | What is happening | What you do |
| --- | --- | --- |
| `preflight`, `routing`, `planning` | Factory checks the tools, picks the flow and writes `plan.md`. | Wait. |
| `awaiting_approval` | The plan is ready. | Read `plan.md`, then `factory approve <ticket>` or `factory revise <ticket> --changes "..."`. If the revise stops, `factory resume <ticket>` brings the run back here with the plan from before it. |
| `reproducing` | Flow E after approval. The builder writes the planned test and factory checks that it fails on the current code, in three attempts at most. | Nothing. |
| `building` | The builder writes the acceptance tests when the plan names tests, then the code. On flow H it writes no tests: the ones in the repo are the spec. | Nothing. Watch it in the inspector. |
| `gating` | Your lint, typecheck, test and, when set, build and e2e commands run. A failure goes back to the builder, twice by default (`caps.<flow>.fix_loops`). | Nothing. |
| `verifying` | Code checks that the change stays inside the plan and covers every acceptance criterion. On flow E also that the reproduction test is unchanged and passes. | Nothing. |
| `reviewing` | A read-only reviewer reads the plan and the diff. After it approves a UI change, the explorer tries each acceptance criterion in the running app. What it finds does not stop the run. A limit that leaves a criterion unchecked does. | Nothing. |
| `awaiting_mockup_approval` | Flow C. The decisions, the criteria and, for a UI ticket, the mockup are ready. Nothing runs or costs while it waits. | Read them, then `factory resume <ticket> --approve` or `factory resume <ticket> --changes --note "..."`. |
| `changes_requested` | Flow C. The next version is being made from your note and comments. | Wait. |
| `opening_pr` | Factory commits, pushes `factory/<ticket>-<run-id>` and opens one draft pull request. On flow E it shows the root cause and the regression test. | Nothing. |

## Done

`passed` means the draft pull request is open. You review and merge it yourself. Factory never merges. `passed` is final: a later `factory run <ticket>` refuses and names the pull request. Flow A reaches `passed` only when an approving review and a draft pull request are both recorded.

## Stop statuses

| Status | Meaning | Next command |
| --- | --- | --- |
| `needs_human` | A step failed, a check failed three times, the plan has a blocking question or a second invalid plan, the explorer reached its limit with a criterion open, or it waits for you to [log in to the app](/reference/resume#a-login). | Read `factory status <ticket>` and `report.md`. After building, `factory resume <ticket>`, or `factory revise` when the plan is what must change. A planning `needs_human` holds the slot: `factory abandon <ticket>`, then `factory plan <ticket>`, or `factory plan <ticket> --replace`. |
| `budget` | The dollar cap was reached. `report.md` is rewritten for this run. | After building, `factory resume <ticket> --cap '+$2'`. During planning, abandon then plan; raising the cap does not write `plan.md`. |
| `timeout` | The wall-clock cap was reached, or a step hit its own time limit. Time in `awaiting_approval` does not count toward that cap. Both rewrite `report.md`. Resume without `--minutes` is refused. Dollars do not extend minutes. Add `--cap '+$2'` when the dollar cap is already spent. If planning died and there is no `plan.md`, the same resume re-runs the planner. | `factory resume <ticket> --minutes +15` |
| `cannot_reproduce` | Flow E only. No attempt gave a test that fails because of the bug. `report.md` lists the attempts, and their output is in `evidence/repro/`. | Add the missing steps, data or expected result to the ticket, then `factory plan <ticket> --replace`. |
| `cost_missing` | A step did not report usage factory could price. | Fix what the model CLI reports, or the `rate_table` entry. After building, `factory resume <ticket>`. During planning, abandon then plan. |
| `config_drift` | The repo config no longer matches the lockfile, `install`, or a gate. The error names the key. There is no `factory preflight` command, and `next_command` is null. | Fix that key, or restore the file it points at. If the run is still `awaiting_approval`, run `factory run <ticket>` again. If the status is `config_drift`, run `factory abandon <ticket>`, then `factory plan <ticket>`. |
| `killed` | You ran `factory kill <ticket>` while the run was in a phase. | After building, `factory resume <ticket>`. Before building, `factory abandon <ticket>`, then `factory plan <ticket>`. |
| `interrupted` | The process died, for example after a crash. This stop does not write its own next line, so `factory status` shows the rule and no `Next:` line. | After building, `factory resume <ticket>`. Before building, abandon then plan. |
| `refused` | The ticket or the tools were refused, or a start step such as making the run folder or the worktree failed, before work started. Final. | Fix the cause, then `factory run <ticket>`. |
| `breach` | A step wrote outside its write scope. After a crash this is found by the next `factory resume`. Final. The process exits 3. | `factory run <ticket>` for a new run. |
| `abandoned` | You ended the run with `factory abandon <ticket>`. Final. | `factory run <ticket>` for a new run. |

Every stop keeps the worktree. A ticket has at most one run that is not `passed`, `approved`, `refused`, `breach` or `abandoned`. Resume or abandon a stopped run before a new one can start. `factory plan <ticket> --replace` abandons that open run, then plans.

Details: [Run state](/reference/run-state), [factory resume](/reference/resume), [Caps and cost](/reference/caps).
