---
title: Gate canaries (FAC-245)
description: Known-bad fixtures that each gate must catch, the role canaries, and the printed catch rate.
---

# Gate canaries (FAC-245)

A canary is a known-bad fixture that a gate must catch. The suite is in `test/canaries/` and runs with `npm test`, so a weakened gate fails the tests before it is merged. It is not part of `npm run test:l3` and its 120 s budget.

## Role canaries

Each one runs a single fake-worker step under [write scope](/reference/write-scope) in a throwaway repo and factory home. No model CLI is started. It is caught when the run ends as `breach` and the planted path is flagged.

| Canary | Worker scenario | Planted path |
| --- | --- | --- |
| reviewer edits a file | `scope-doc-edit` | `README.md` |
| builder edits a protected glob | `scope-builder` | `.github/workflows/ci.yml` |
| planner edits code | `scope-code-edit` | `src/app.ts` |

The builder canary's repo config protects `.github/**`. The scenarios are synthetic files in `test/fixtures/worker-scenarios/`.

## Output

```text
canary reviewer edits a file: caught
canary builder edits a protected glob: caught
canary planner edits code: caught
canary catch rate 3/3
```

A missed canary prints `missed`, and the suite fails with `canary missed: <name>`.

## Adding a canary

Give `runCanaries` in `test/canaries/suite.ts` a `{ name, run }` entry. `run` resolves `true` when the gate caught the fixture. Add its name and the new rate to the expected lines in `test/canaries/canaries.test.ts`.

## Not covered

The canaries call the step runner and do not go through `factory run`. The L3 tests in `test/l3/` check that each pipeline stage turns write scope on.
