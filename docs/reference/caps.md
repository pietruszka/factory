---
title: Caps and cost (FAC-22)
description: Per-run dollar and wall-clock caps, cap_usd_effective, summing across attempts, reported and estimated cost, cost_missing, budget and timeout stops, the next action, and what is deferred.
---

# Caps and cost (FAC-22)

A run has a dollar cap and a wall-clock cap. The factory sums what a run has spent across all attempts and stops the run when a cap is reached. The code is `src/cost/`, with a hook in `src/run-state/`. It is a library: there is no new `factory` command. `runSteps` (see [Run state](/reference/run-state)) takes an optional `budget` from `openBudget(run, cost)`; without it, steps run as before.

## Defaults and override

The caps come from `config.caps[flow]` (see [Factory config](/reference/factory-config)). This ticket uses them; it does not change them.

| Flow | Dollars | Minutes |
| --- | --- | --- |
| `A`, `C` | 5 | 30 |
| `E` | 6 | 45 |
| `F`, `H` | 2 | 15 |

A per-repo file replaces a flow's values for that repo only; other repos keep the defaults. `flowCaps(config.caps, flow)` returns `{ usd, minutes }`. An unknown flow is `unknown_flow`.

## A plan with parts (FAC-328)

The flow A cap applies to each [part of the plan](/reference/plan-contract#parts-of-a-plan-fac-328). `planScope` in `src/cost/caps.ts` multiplies the flow's dollars and minutes by the number of parts. `factory plan`, `factory revise` and a `factory resume` that ends in `awaiting_approval` return the result as `parts`, `max_cost_usd` and `max_minutes`, and the message states it when there is more than one part. Three parts with the default caps are at most $15.00 and 90 minutes. A cap raised on resume is not in that number.

While `factory run` builds such a plan, `checkCaps` counts only the dollars, the time and the added minutes since the latest `part_started` event. The first part also carries the planning. A stop names the part: `Part 2 of 3 (Delete a todo) spent $5.00 and reached its $5.00 cap.` A raise with `--cap` or `--minutes` is for the part that stopped: when the next part starts, `runs.cap_usd_effective` is the flow's dollars again.

## cap_usd_effective

`startRun(context, input, { caps })` stores `runs.cap_usd_effective` from the flow's `usd`. When the input already sets `cap_usd_effective`, that value is kept; this is how a later resume can use a raised cap. Without `caps`, nothing is stored and the run has no dollar cap. The wall-clock cap is not stored: the caller passes the flow's `minutes` in `cost.minutes`.

## Summing

A Budget's `enforce()` compares the run with its caps. `checkCaps` in `src/cost/budget.ts`, re-exported from `caps.ts`, returns `within`, `budget` or `timeout`.

- **Cost** is the sum of `events.cost_usd` for the run, over every attempt. An event with no `cost_usd` adds nothing; an absent field is never counted as zero.
- **Wall-clock** is cap time: `Deps.now()` minus `runs.started_at`, minus every interval from a `run_status` event whose `to` is not a phase until the next `run_status` event whose `to` is a phase, minus every interval spent in `awaiting_approval` or `awaiting_mockup_approval`. The cap is the flow's minutes plus the sum of `minutes_added` over the run's `resumed` events. A run with no stop interval, no approval wait and no `resumed` event is still `Deps.now()` minus `runs.started_at`. A recorded `worktree_install` interval counts when it falls outside `awaiting_approval`. Install time counts toward the time cap, not toward model cost. Time the machine is asleep counts, because the cap uses wall time minus stopped intervals and approval waits only. The run report and the inspector still include approval wait in displayed duration.
- A cap counts as reached when the value is equal to it.

## Reported and estimated cost

After each step, `normaliseUsage` produces the dollar figure and flags it. `runSteps` writes it as an `events` row of type `usage` with `cost_usd` and `usage_source`.

| `usage_source` | When |
| --- | --- |
| `reported` | The CLI reported a numeric cost. A reported `0` (for example a free model) is a reported zero. |
| `estimated` | No reported cost, but reported tokens that the config `rate_table` can price. |

A priced `usage` row also stores `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `reasoning_tokens`, `context_used` and `context_window`. A component the CLI did not report is null, not zero. `output_tokens` leaves reasoning out. The `agent` CLI includes reasoning in the output it reports, so the `cursor-agent` adapter subtracts it; OpenCode already reports the two apart. The dollar estimate adds both at the output rate, so each token is priced once. An unpriced step still writes no row.

Estimates use the merged config `rate_table`, not the built-in table used by the adapter tests. The factory does not invent a price: a model with no entry, or a null rate for a token kind that was used, cannot be priced. The caps enforce on whichever figure was produced. The run report (see [Run folder](/reference/run-folder)) keeps splitting the two totals.

## cost_missing

`cost.expectedUsage` lists the fields the runtime must report: `tokens` (any token count) and `cost` (a numeric dollar figure). Cursor and the default estimate path expect `tokens`; OpenCode, when declared, expects `cost`. Copilot CLI is not covered.

A successful step ends as `cost_missing` when:

- an expected field is absent, or
- tokens were reported but cannot be priced.

The step is checkpointed `failed` with `exit_reason` `cost_missing`, the run moves to `cost_missing` through `transition`, and no `cost_usd` is written for the absence. Tokens that were reported and can be priced are an estimate, not `cost_missing`.

## Budget and timeout

Caps are checked before and after each step, so the last step is checked too.

- Summed cost at or over `cap_usd_effective` stops the run as `budget`.
- Elapsed wall-clock at or over the flow's minutes plus the minutes granted on resume stops the run as `timeout`. A step that hits its own 15 minute timeout also stops as `timeout` even when the wall-clock cap is not reached, and that next line names `--minutes +15`. The plan step is not limited by that 15 minute default: its timeout is the remaining flow wall-clock.

The worktree is never removed. A step's `timeoutMs` is tightened to the wall-clock left in the run, so a hang cannot run past the cap by more than the step timeout. A step stopped for time is killed with `Spawner.killTree`, which sends SIGKILL.

## Next action

Each stop of a step writes an `events` row of type `run_stop` whose payload has a `next` text. While the run's status is still that stop, `writeReport` prints it under `## Next action`.

A `budget` or wall-clock `timeout` stop also rewrites `report.md` for this run id. The worktree path in the report is `worktreePath` for that run. For every other stop of a step, `cost_missing` and a step's own time limit included, `stopStage` writes `report.md` when the run has a worktree. See [Run state](/reference/run-state#a-stopped-step).

```mermaid
flowchart LR
  step["runSteps"] --> enf["Budget.enforce"]
  enf --> rec["recordStop"]
  rec --> tr["transition to budget or timeout"]
  tr --> rep["writeReport for this run id"]
```

`Budget.enforce` records the stop, moves the run, then replaces `report.md`. `stopStage` then throws and keeps that `run_stop`.

```mermaid
flowchart TD
  start["runs.started_at"] --> clock["budget.wallClock"]
  events["run_status events"] --> stopped["stoppedMs"]
  events --> wait["approvalWaitMs"]
  stopped --> clock
  wait --> clock
  clock --> elapsed["elapsedMs without stops or awaiting_approval"]
  elapsed --> cap{"elapsedMs at the minute cap"}
  cap -->|yes| next["timeoutNext: --minutes +15"]
```

The cap clock pauses in `awaiting_approval`. A timeout next names `--minutes +15` and says dollars do not extend minutes.

- **Budget:** the amount spent and the cap. After building, resuming needs an explicit cap, for example `factory resume FE-123 --cap '+$2'`. The amount in the message is always enough for what the run spent. A planning `budget` stop names `factory abandon FE-123`, then `factory plan FE-123` (`factory plan FE-123 --replace` does both).
- **Timeout:** the elapsed minutes, for example `30 min`, that dollars do not extend minutes, and that resuming needs an explicit wall-clock raise, for example `factory resume FE-123 --minutes +15`. A planning `timeout` with no `plan.md` keeps that same `--minutes +15` line; resume then re-runs the planner.
- **cost_missing:** the step and the fields that were missing. After building, fix the usage or `rate_table` and resume. During planning, fix that, then abandon and plan again.

[`factory resume`](/reference/resume) and its `--cap` flag take the build-phase next step. `--cap +$N` adds dollars only; `--minutes +N` adds minutes; time spent stopped and time in `awaiting_approval` do not count toward the cap; a `timeout` resume without `--minutes` is refused. A plan-phase `budget` or `cost_missing` does not resume into building.

## Deferred

- **Turn caps.** No Page gives a default turn count, so no turn cap is enforced and there is no `caps.<flow>.turns` key.
- **Live usage streaming.** Caps are enforced at step end. The CLIs report usage only at step end, so nothing is checked mid-step; the wall-clock check still catches a hang. Cursor agent is started with `--output-format stream-json` and usage is read from the terminal result event, so a mid-step dollar cap cannot fire (NFR-13). Cursor agent streams usage: no.

## Overhead (NFR-18)

Orchestrator overhead is the run's wall duration minus model step time, gate command time and time spent in `awaiting_approval`. It is at most 30 s and at most 5 percent of that duration. Startup is preflight plus worktree creation, excluding install, and is at most 20 s. These are estimates. `overheadSummary` computes them from the event log and does not read the clock. A run with no `ended_at` is `run_not_ended`. The [M2 exit report (FAC-81)](/reference/m2-exit-report) records the 2026-12-08 live pass. Orchestrator time and startup were within these limits on all three passes. NFR-13 overshoot was 0.00.
- The rate-table age warning (FAC-26), Copilot CLI and the Admin API.
