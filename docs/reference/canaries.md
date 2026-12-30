---
title: Gate canaries (FAC-245, FAC-250, FAC-324)
description: Known-bad fixtures that each gate must catch, the role, mockup and explorer canaries, and the printed catch rate.
---

# Gate canaries (FAC-245, FAC-250, FAC-324)

A canary is a known-bad fixture that a gate must catch. The suite is in `test/canaries/` and runs with `npm test`, so a weakened gate fails the tests before it is merged. It is not part of `npm run test:l3` and its 180 s budget.

## Role canaries

Each one runs a single fake-worker step under [write scope](/reference/write-scope) in a throwaway repo and factory home. No model CLI is started. It is caught when the run ends as `breach` and the planted path is flagged.

| Canary | Worker scenario | Planted path |
| --- | --- | --- |
| reviewer edits a file | `scope-doc-edit` | `README.md` |
| builder edits a protected glob | `scope-builder` | `.github/workflows/ci.yml` |
| planner edits code | `scope-code-edit` | `src/app.ts` |

The builder canary's repo config protects `.github/**`. The scenarios are synthetic files in `test/fixtures/worker-scenarios/`.

## Mockup canary

It gives the [mockup comparison](/reference/verifiers) two stored 480x320 images from `test/fixtures/sandbox/`: the approved `todo-v2-mockup.png` and `todo-v2-screenshot.png` with the [planted difference](/reference/sandbox). It is caught when the comparison fails. No browser, dev server or model runs, and no vision judge is asked. The output says only `caught` or `missed`, never where the images differ.

A second test raises the limit of differing pixels until the screenshot passes, and checks that the canary is then `missed`.

## Explorer canary

It runs the [explorer](/reference/review#the-explorer) on a fake browser page whose feature is broken: the click works and the count stays 0. The model is scripted and answers only from the page text in its prompt file. It clicks until the page says the item was added, then says `broken` for a count of 0 and `seen` for any other. It is caught when the stored check row of the criterion is `broken`, so a stale page, a dropped click or a lost verdict is a miss. A second test gives it a page whose count goes up, and checks that the canary is then `missed`.

This proves that a fault on the page reaches the stored verdict. It does not show that a real model notices a fault. No browser, dev server or model runs.

## Output

```text
canary reviewer edits a file: caught
canary builder edits a protected glob: caught
canary planner edits code: caught
canary todo-v2 differs from its mockup: caught
canary explorer sees a count that stays 0: caught
canary catch rate 5/5
```

A missed canary prints `missed`, and the suite fails with `canary missed: <name>`.

## Adding a canary

Give `runCanaries` in `test/canaries/suite.ts` a `{ name, run }` entry. `run` resolves `true` when the gate caught the fixture. Add its name and the new rate to the expected lines in `test/canaries/canaries.test.ts`.

## Not covered

The canaries call the step runner, the image comparison and the explorer directly and do not go through `factory run`. The L3 tests in `test/l3/` check that each pipeline stage turns write scope on. The stored screenshot is not captured again, so a change to the capture does not reach the mockup canary.
