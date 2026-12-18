---
title: M2 exit report (FAC-81)
description: Recorded M2 exit measurements from the 2026-12-08 live pass. The OpenCode smoke was not run.
---

# M2 exit report (FAC-81)

Status: recorded on 2026-12-08. Three of three passes ended `passed`. This page is written by hand. The docs build does not run the generator, and `npm run m2:exit` is not part of CI. Do not run the live step again without the owner's approval.

Three passes of `npm run m2:exit` ran on 2026-12-08, on one sample story, against a private sandbox origin. By the owner's decision this was not the bundled todo-v0 sample, because the draft PRs need a real remote. Each pass used its own subhome (FAC-142). All model steps were `grok-4.7` on `cursor-agent`, by the owner's decision. visionJudge stayed `cli: null`, model `grok-4.7`, family `grok`. Codex was not used, so FAC-40 is not a dependency of this pass. No grok-4.7 price is shipped. Costs below are estimates from the throwaway home's rate table, not billing.

Total cost was 5.20 USD against a 15.00 USD budget. Per-run caps were 5.00 USD and 30 minutes (1800000 ms). Every pass was within both.

## Runs

Each pass has its own event log, so the generator renders one row per pass. This table was assembled by hand.

| Pass | Cost USD | Duration ms | Status | Draft PR |
| --- | --- | --- | --- | --- |
| 1 | 2.0717 | 908737 | passed | yes |
| 2 | 1.3275 | 540143 | passed | yes |
| 3 | 1.8002 | 527446 | passed | yes |

## NFR-13

Mid-step cap enforcement is deferred. Cursor agent is started with --output-format json and usage is read from the final result object, so a mid-step dollar cap cannot fire.

That sentence is the 2026-12-08 pass. Those runs used `--output-format json`. Current runs use `--output-format stream-json`, and usage is still read from the terminal result event.

| Pass | Cap USD | Spent USD | Overshoot USD |
| --- | --- | --- | --- |
| 1 | 5.00 | 2.0717 | 0.00 |
| 2 | 5.00 | 1.3275 | 0.00 |
| 3 | 5.00 | 1.8002 | 0.00 |

Cursor agent streams usage: no

## NFR-18

Orchestrator time excludes model steps, gate commands and waiting in awaiting_approval. Startup is preflight plus worktree creation and excludes install. Limits: 30000 ms, 5 percent of duration, startup 20000 ms.

| Pass | Total ms | Orchestrator ms | Startup ms | Result |
| --- | --- | --- | --- | --- |
| 1 | 908737 | 6945 | 2262 | within |
| 2 | 540143 | 6655 | 2188 | within |
| 3 | 527446 | 6127 | 3469 | within |

The figures are estimates. Orchestrator time is wall duration minus model, gate and operator time. Startup is the tagged preflight and worktree-creation spans. A run with no `ended_at` is refused as `run_not_ended`. The summary does not read the clock.

## OpenCode smoke (M2-13)

not run; deferred.

How to start the client non-interactively is still open for OpenCode 2.x (`run --command` was removed). See [The factory command](/reference/cli).

## Observations

- No PR added or changed tests, although the story named the test file.
- The private sandbox origin has no CI, so the PRs carry no checks. "Hidden tests pass" and "gates green on the PR" could not be shown beyond the factory's own gates.
- `factory status` showed an active pass as stale about a minute after its last event.
- Each pass has its own event log, so the report renders one row per pass, and the combined table was assembled by hand.
