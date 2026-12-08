---
title: M2 exit report (FAC-81)
description: Template for the M2 exit measurements. The live pass is not recorded.
---

# M2 exit report (FAC-81)

Status: template. Live pass^3 is not recorded. This page is written by hand. The docs build does not run the generator, and `npm run m2:exit` is not part of CI. Do not run the live step without the owner's approval.

All live roles are `grok-4.7`. Planner, builder and reviewer use `cursor-agent`. visionJudge is `cli: null`, model `grok-4.7`, family `grok`. No grok-4.7 price is shipped. FAC-40 is not a dependency.

## Runs

| Run | Cost USD | Duration ms | Status | Draft PR |
| --- | --- | --- | --- | --- |

## NFR-13

Mid-step cap enforcement is deferred. Cursor agent is started with --output-format json and usage is read from the final result object, so a mid-step dollar cap cannot fire.

| Run | Cap USD | Spent USD | Overshoot USD |
| --- | --- | --- | --- |

Cursor agent streams usage: no

## NFR-18

Orchestrator time excludes model steps, gate commands and waiting in awaiting_approval. Startup is preflight plus worktree creation and excludes install. Limits: 30000 ms, 5 percent of duration, startup 20000 ms.

| Run | Total ms | Orchestrator ms | Startup ms | Result |
| --- | --- | --- | --- | --- |

The figures are estimates. Orchestrator time is wall duration minus model, gate and operator time. Startup is the tagged preflight and worktree-creation spans. A run with no `ended_at` is refused as `run_not_ended`. The summary does not read the clock.

## OpenCode smoke (M2-13)

not run

How to start the client non-interactively is still open for OpenCode 2.x (`run --command` was removed). See [The factory command](/reference/cli).
