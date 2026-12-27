---
title: M3 exit report (FAC-134)
description: L3 evidence for flows E and F, how a live pass is graded, and the live passes, which have not been run yet.
---

# M3 exit report (FAC-134)

Status on 2026-12-27: the L3 part passes. **The live passes have not been run**, so M3 is not closed. They spend money and need the owner's approval.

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

Not run. [`npm run m3:exit`](/reference/scripts#m3-exit) prints one table per flow to paste here.

| Flow | Passes | Result |
| --- | --- | --- |
| E, the bug task | 0 of 3 | not run |
| F, the review task | 0 of 3 | not run |
