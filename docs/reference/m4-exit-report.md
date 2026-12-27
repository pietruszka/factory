---
title: M4 exit report (FAC-252)
description: L3 evidence for flow H, the canary catch rate and the mockup check on the todo-v2 UI task, and what no test covers.
---

# M4 exit report (FAC-252)

Status on 2026-12-27: every M4 exit criterion passes at L3, which is all this exit asks for. No real model was started. M3 is still open: flow E failed its first live pass and has to run again ([M3 exit report](/reference/m3-exit-report)).

## Results

| Criterion | Evidence | Test file | Result |
| --- | --- | --- | --- |
| H-1: a T0 chore is built with the existing tests as its spec | A bump of `eslint` goes from ticket to a `chore(...)` draft pull request with no `write_tests` step, and the criterion is checked by a test the sample already has | `test/l3/m4-exit.test.ts` | passed |
| H-2: every gate runs, and the lockfile changes only what the ticket intends | Lint, typecheck, test and build all run. A lockfile that also changes `vitest` stops as `needs_human`, names `vitest` and opens no pull request | `test/l3/m4-exit.test.ts` | passed |
| H-3: risky chores are refused as T2 | A major bump, a runtime dependency and a new package are each refused with their own reason, before any worker or worktree | `test/l3/m4-exit.test.ts` | passed |
| Canary catch rate is 100% | `npm test` prints `canary catch rate 4/4`: three [role canaries](/reference/canaries#role-canaries) and the [mockup canary](/reference/canaries#mockup-canary). A missed canary fails the suite | `test/canaries/canaries.test.ts` | 4 of 4 caught |
| The `todo-v2` UI task fails the mockup check on its planted difference | `TODO-3` with `--mockup` fails in exactly the expected regions, and the fix prompt names them. After the builder's fix the page passes and one draft pull request opens | `test/l3/m4-exit.test.ts` | passed |
| A taken `ui.port` stops the verifier | The run stops as `needs_human` with `Port 5199 (ui.port) is already taken, so the dev server was not started.` | `test/l3/m4-exit.test.ts` | passed |

The scenarios run `factory plan`, `approve` and `run` on the to-do sample in a throwaway home. The worker, the gate results, the ticket source, the code host, the dev server and the browser are fakes. The browser fake answers with the stored screenshot of `todo-v2`, and with the mockup once the worktree's heading has the approved colour.

The expected regions are read from the [private files](/reference/sandbox#the-bug-task-and-the-review-task-fac-132) and compared as true or false, so no test output shows them.

## Checked once by hand

On 2026-12-27 the capture and the comparison ran against the real `todo-v2` dev server and Chromium on Linux, without models:

- The page fails in exactly the expected regions.
- With the heading colour corrected, the page passes.
- The port is free again after the server is stopped.

That first check called `captureUi` and `compareWithMockup` directly. The same day two whole runs followed, `factory plan`, `dev-approve` and `run`, with a scripted worker, real `npm ci`, real gates and a recording code host:

- `TODO-4`, a real bump of `typescript-eslint`, passed the lockfile check, all four gates and ended as a chore draft.
- `TODO-3` failed the mockup check on the real `todo-v2` page, passed after one fix loop and ended as a draft. Its test gate left out the two unit tests that fail on `todo-v2` by design. With them the test gate is red, because the ticket does not cover the `todo-v1` bug.

## Not covered

- **Capture from a real dev server.** No automated test does it, only the checks by hand above. The opt-in browser tests (`npm run test:inspect-browser`) open only the inspector.
- **Real models.** The optional live chore and live UI task have not been run. They need the owner's approval before any spend.
- **The first build of a UI task does not see the mockup.** The planner and builder prompts do not name it. The builder gets its path only after the check has failed once.
- **Vision judge.** None is connected (D-6), so results say `vision: not run` and the pixel comparison decides alone.
- **Other fonts.** The mockup was rendered on Linux. On macOS, text can differ enough to fail regions that match on Linux.
