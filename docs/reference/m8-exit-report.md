---
title: M8 exit report (FAC-262)
description: L3 evidence that flow C goes from a vague UI ticket to an approved plan with no Jira write and no token spent while it waits, one pass with a real FigCraft, and what no test covers.
---

# M8 exit report (FAC-262)

Status on 2026-12-28: the M8 exit criterion passes at L3, which is all this exit asks for. The same day flow C also passed once with a real `figcraft-cli` and scripted model replies ([below](#with-a-real-figcraft)). It has not run with a real model yet.

One test, `test/l3/flow-c-exit.test.ts`, drives a single ticket through the real commands. Its criteria are vague and it names no file:

| Step | What the test checks |
| --- | --- |
| `factory plan` | Refused before any model step, and the next command is `factory refine` |
| `factory refine` | A citation of a line that does not exist goes back to the model, the second reply passes, and version `v1` is exported as PNG and PDF |
| A week of waiting | No token, no cost and no open process. A second `factory plan` is refused as `refinement_not_approved` |
| `factory inspect` | Shows the open question and `v1`, refuses a `POST`, and changes nothing |
| `factory resume --changes --note` | One revision exports `v2`, and the run waits for a second week |
| `factory resume --approve` | Starts no model step. The inspector shows the approval of `v2` |
| `factory plan` | The planner is given the decisions, the criteria and the `v2` PNG, not the `v1` one |
| `factory approve`, `factory run` | The plan is built and ends in one draft pull request, the first write to a code host |
| All of them | The ticket source records five reads. It has no write method |

The worker, the FigCraft server, the ticket source, the code host, the gate results and the clock are fakes, and the home is a throwaway. The [network guard](/reference/testing#network-guard) fails the test on any call that leaves the machine. Refusals, retries and tickets without UI are covered one by one in `test/l3/refine.test.ts`.

## With a real FigCraft

On 2026-12-28 `factory refine`, `resume --changes`, `resume --approve` and `plan` ran on macOS with `figcraft-cli` 0.21.0, in a throwaway home. Only the model replies and the ticket were scripted, so it cost nothing. A throwaway script drove it, and it is not in the repo.

- Two overlapping layers were found in FigCraft's own boxes, and the drawing went back to the model once.
- `comment.list` answers `{"comments": [...]}`. The comment reached both revision prompts, and was still resolved after the file was saved and opened again.
- Both versions, `v1` and `v2`, are in the file's history, and each frame has a PNG and a PDF.
- `--approve` left `devStatus: readyForDev` on both frames.
- No `figcraft-cli` process was left.

It showed one bug, now fixed. A mockup could ask for the `Medium` font style, which FigCraft's Inter does not have, so the text was drawn in Regular. The choice is now Regular, SemiBold or Bold.

## Not covered

- **FigCraft in the automated tests.** They use a fake server, so a changed answer of a later `figcraft-cli` shows only in a run like the one above.
- **A real model.** No live run has shown how good the questions, the criteria or the drawings are.
- **The built page against the approved mockup.** `factory plan` does not hand the flow C mockup to the mockup check. That check still needs `--mockup <file>`.
