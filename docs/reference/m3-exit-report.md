---
title: M3 exit report (FAC-134)
description: L3 evidence for flows E and F, how a live pass is graded, and the results of the live passes.
---

# M3 exit report (FAC-134)

Status on 2026-12-27: the L3 part passes, and both flows passed live, 3 of 3 each, in the second run.

## L3 scenarios

Both files run the `todo-v1` sample through `runM3Pass`, the same function a live pass uses, with a fake worker, scripted gates and recording hosts.

| Item | Scenario | Test file | Result |
| --- | --- | --- | --- |
| E-1 | A new test fails on the base commit before any code changes | `test/l3/flow-e-exit.test.ts` | passed |
| E-2 | A bug that no test reproduces ends `cannot_reproduce` after three attempts | `test/l3/flow-e-exit.test.ts` | passed |
| E-3 | The frozen test and every criterion pass after one fix loop | `test/l3/flow-e-exit.test.ts` | passed |
| E-4 | One draft pull request shows the root cause and the regression test | `test/l3/flow-e-exit.test.ts` | passed |
| F-1 | The pull request is read with its ticket and every gate runs on its head | `test/l3/flow-f-exit.test.ts` | passed |
| F-2 | Each criterion is met or not met, with file and line | `test/l3/flow-f-exit.test.ts` | passed |
| F-3 | A second model keeps, marks and drops findings | `test/l3/flow-f-exit.test.ts` | passed |
| F-4 | `review.md` is on the clipboard and no host is written to | `test/l3/flow-f-exit.test.ts` | passed |

## How a live pass is graded

`gradeM3Pass` in `src/cost/m3-exit-report.ts` reads the event log after the run. No model grades anything.

| Check | Flow E, `TODO-1` | Flow F, `TODO-2` |
| --- | --- | --- |
| Status | `passed`, so the gates are green | `passed` |
| Limits | under 6.00 USD and 45 minutes | under 2.00 USD and 15 minutes |
| Outcome | a draft pull request, and the hidden test passes in the finished worktree | every planted defect is caught, and the suggested verdict is not `approve` |
| Writes | the branch and the draft pull request | no draft pull request, and no `gh` or `acli` call |

A planted defect is caught by a finding that the filter kept, in the same file and on a line inside the defect's range. A low-confidence or dropped finding does not count. A missed defect is named by its id.

The limits are fixed in code and do not follow the configured caps. Costs are estimates from the throwaway home's rate table, not billing.

## Live passes

[`npm run m3:exit`](/reference/scripts#m3-exit) ran twice on 2026-12-27. Both runs used `grok-4.7` for the planner, builder and reviewer and `grok-4.6` for the filter, all on `cursor-agent`. Both models were priced at 2.00 USD input, 6.00 output, 0.50 cache read and 2.00 cache write per million tokens.

### Second run, passed

At commit `35af7cf`. The six passes cost about 5.04 USD.

#### Flow E: the bug task

| Pass | Run | Cost USD | Duration ms | Status | Draft PR | Hidden test | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | run_318113e9-bbe5-4313-b958-35f5934910f2 | 1.36 | 221753 | passed | 1 | passed | pass |
| 2 | run_b10e1ea8-4a63-48a7-8917-a997d40cab24 | 1.20 | 192023 | passed | 2 | passed | pass |
| 3 | run_82255e19-beec-45be-963f-d5ec5691b468 | 1.28 | 190315 | passed | 3 | passed | pass |

3 of 3 passed.

#### Flow F: the review task

| Pass | Run | Cost USD | Duration ms | Status | Defects caught | Verdict | Host calls | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | run_12ff99ea-a678-45c6-9959-7f98f87e68cb | 0.48 | 112846 | passed | 3/3 | changes_requested | 0 | pass |
| 2 | run_65766750-eb62-4645-8df8-9db7424d6fe3 | 0.34 | 76566 | passed | 3/3 | changes_requested | 0 | pass |
| 3 | run_93498944-ea01-42c2-bd8c-4d21118dcd0f | 0.38 | 74257 | passed | 3/3 | changes_requested | 0 | pass |

3 of 3 passed.

### First run, flow E failed

The first run was at commit `c402409`. The four passes cost about 1.52 USD.

#### Flow E, first run

| Pass | Run | Cost USD | Duration ms | Status | Draft PR | Hidden test | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | run_359a0ba6-79ae-46c2-9f6b-505d1a65afe6 | 0.32 | 70996 | breach | none | failed | failed: status breach, no draft PR, hidden test failed |

0 of 3 passed. A failed pass stops its flow, so passes 2 and 3 did not start.

The planner ran the test gate from its context pack to see the bug. That command writes `coverage/junit.xml`, and a planner may change only `plan.md`, so the [write scope](/reference/write-scope) check ended the run. The run never reached the builder, so there was no fix for the hidden test to check. The sample's config now lists `coverage/**` and `dist/**` in `snapshot_ignore`, and the planner in `test/l3/flow-e-exit.test.ts` writes the same file.

#### Flow F, first run

| Pass | Run | Cost USD | Duration ms | Status | Defects caught | Verdict | Host calls | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | run_03a608b0-ae4f-4920-9284-100d67be6ab3 | 0.36 | 84587 | passed | 3/3 | changes_requested | 0 | pass |
| 2 | run_ceaebe26-fd11-4ac5-99d5-5c2e6bbef540 | 0.39 | 88364 | passed | 3/3 | changes_requested | 0 | pass |
| 3 | run_2ea7e61c-6dd7-4dde-bfb1-a6bdd7e9819a | 0.45 | 96712 | passed | 3/3 | changes_requested | 0 | pass |

3 of 3 passed.
