---
title: M4 exit report (FAC-252)
description: L3 evidence for flow H, the canary catch rate and the mockup check on the todo-v2 UI task, and what no test covers.
---

# M4 exit report (FAC-252)

Status on 2026-12-27: every M4 exit criterion passes at L3, which is all this exit asks for. Both optional live tasks then passed with real models, the UI task after one bug fix and a resume ([below](#live-run)). M3, which this exit depends on, passed its live runs the same day ([M3 exit report](/reference/m3-exit-report)).

## Results

| Criterion | Evidence | Test file | Result |
| --- | --- | --- | --- |
| H-1: a T0 chore is built with the existing tests as its spec | A bump of `eslint` goes from ticket to a `chore(...)` draft pull request with no `write_tests` step, and the criterion is checked by a test the sample already has | `test/l3/m4-exit.test.ts` | passed |
| H-2: every gate runs, and the lockfile changes only what the ticket intends | Lint, typecheck, test and build all run. A lockfile that also changes `vitest` stops as `needs_human`, names `vitest` and opens no pull request | `test/l3/m4-exit.test.ts` | passed |
| H-3: risky chores are refused as T2 | A major bump, a runtime dependency and a new package are each refused with their own reason, before any worker or worktree | `test/l3/m4-exit.test.ts` | passed |
| Canary catch rate is 100% | `npm test` printed `canary catch rate 4/4`: three [role canaries](/reference/canaries#role-canaries) and the [mockup canary](/reference/canaries#mockup-canary). A missed canary fails the suite | `test/canaries/canaries.test.ts` | 4 of 4 caught |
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

## Live run

On 2026-12-27 the owner ran both tasks on macOS at commit `30b2985`, with real models, and resumed `TODO-3` once:

| Task | Result | Cost (estimated) | Time |
| --- | --- | --- | --- |
| `TODO-4` (flow H) | `passed`: all four gates and the lockfile check, an approving review, a draft pull request | 1.01 USD | 2 min 33 s |
| `TODO-3` (UI task) | `needs_human` on a taken port, after one mockup fix step | 4.67 USD of a 5 USD cap | 7 min 29 s |
| `TODO-3`, resumed at `66a946d` | `passed`: the mockup check, an approving review, a draft pull request | 1.12 USD more, 5.79 USD in total | 2 min 31 s more |

What `TODO-3` showed:

- The planner found the approved mockup in the run folder without being told, so the builder fixed the planted difference in its first build. The mockup check then failed on a shift of one to two pixels that the builder had added itself, and the fix step removed it. So the live run did not show the check catching the planted difference; the L3 test does.
- The second check stopped with `Port 5199 (ui.port) is already taken, so the dev server was not started.` The first check's own dev server still held the port, and `factory run` did not exit until it was killed.

The cause: `captureUi` records a command with a newline in it. `ps` on macOS prints that newline as `\012`, so `ProcessTable.stillMatches` was false and `killTree` refused to stop the server. The comparison now folds `\012` too. In the resume the mockup check passed, the command exited 0 and the port was free afterwards.

The resume showed two more bugs, both fixed after it:

- **The reviewer read an old diff.** `evidence/diff.patch` was saved only when a phase ended, so the stop on the port lost the diff of the fix step. The review approved the first build's diff, while the pull request holds the fixed page that passed the mockup check. Each fix step now saves the diff as soon as it ends.
- **The report had no duration.** It is written before `passed` sets the end time, so `TODO-4` said "not finished" and the resumed `TODO-3` said "unknown". The last event now stands in for the end time.

## Not covered

- **Capture from a real dev server.** No automated test does it, only the checks by hand above. The opt-in browser tests (`npm run test:inspect-browser`) open only the inspector.
- **A live UI task without a stop.** `TODO-3` passed in two parts, and its live review read the old diff described above. No live run has repeated it since those fixes.
- **The first build of a UI task is not told where the mockup is.** The planner and builder prompts do not name it. In the live run the planner found it anyway. The builder is given its path only after the check has failed once.
- **Vision judge.** None is connected (D-6), so results say `vision: not run` and the pixel comparison decides alone.
- **Other fonts.** The mockup was rendered on Linux. On macOS, text can differ enough to fail regions that match on Linux.
