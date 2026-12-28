---
title: M8 exit report (FAC-262)
description: L3 evidence that flow C goes from a vague UI ticket to an approved plan with no Jira write and no token spent while it waits, and what no test covers.
---

# M8 exit report (FAC-262)

Status on 2026-12-28: the M8 exit criterion passes at L3, which is all this exit asks for. No part of flow C has run against a real `figcraft-cli` or a real model yet.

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

## Not covered

- **A real FigCraft.** The fake server follows FigCraft's documentation. The first real run has to confirm the shape of the `comment.list` answer, that `set_properties` accepts `devStatus`, and that a resolved comment stays resolved after `save_file`.
- **A real model.** No live run has shown how good the questions, the criteria or the drawings are.
- **The built page against the approved mockup.** `factory plan` does not hand the flow C mockup to the mockup check. That check still needs `--mockup <file>`.
