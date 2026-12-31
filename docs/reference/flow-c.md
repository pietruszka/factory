---
title: Flow C refinement
description: The flow C phases, the local files in the run folder, FigCraft root confinement, the mockup pause, and the zero Jira write rule.
---

# Flow C refinement (FAC-254 to FAC-259)

Flow C turns a ticket into something a person can approve before it is built. `factory refine <ticket>` takes any readable ticket, also a clear one, one at tier T2 and an epic (FAC-327): how big the work is comes out of the refinement and is not a condition for it. It questions the ticket against the repo and writes `grill.json` and three markdown files to the run folder. For a UI ticket it also draws a FigCraft mockup. The run then waits, with no process and no tokens, until `factory resume <ticket> --approve` or `--changes` answers it. `factory plan <ticket>` then plans from the approved files. The router rules that send a ticket here from `factory plan` are in [the router](/reference/router#flow-c-refinement-fac-254).

## Phases

```mermaid
stateDiagram-v2
  [*] --> preflight
  preflight --> routing
  routing --> context: factory refine
  context --> grilling
  grilling --> mockup
  mockup --> awaiting_mockup_approval: mockup_pause event
  awaiting_mockup_approval --> approved: resume --approve
  awaiting_mockup_approval --> changes_requested: resume --changes
  changes_requested --> awaiting_mockup_approval: next version v2
  approved --> [*]
```

| Status | Meaning |
| --- | --- |
| `preflight` | Config and tools are checked, as for every flow. |
| `routing` | The ticket is routed as flow C. The `route` event keeps the router's own flow C rule, or says `command:refine`. An unreadable ticket and incomplete `risk_tiers` stop before a run starts. |
| `context` | `ticket.json` and `context/pack.json` are written. A worktree is made at the checkout's HEAD. Nothing is installed. |
| `grilling` | One read-only model step answers what the repo can and lists the open questions. It writes no file itself. |
| `mockup` | A ticket with UI gets a FigCraft mockup. A ticket without UI passes through with no drawing. |
| `awaiting_mockup_approval` | The run is paused. It costs nothing and runs no process while it waits. |
| `changes_requested` | A revision is being made from a note and the open FigCraft comments. It returns to the pause. |
| `approved` | The end of flow C. Flow C never ends as `passed`. |

A stop status (`needs_human`, `timeout`, `budget`, `killed`, and so on) can interrupt any phase. The run is then recovered with `factory abandon <ticket>`.

The flow C cap is `caps.C` in the config: `usd`, `minutes` and `fix_loops`. `factory resume --cap` and `--minutes` apply to a `--changes` revision.

## Local artifacts

Every file is written under `runs/<runId>/`, and nowhere else. Mode is `0600`.

| File | Written by | Contents |
| --- | --- | --- |
| `ticket.json` | `context` | The ticket as read, with the hash used to detect a change. |
| `context/pack.json` | `context` | The context pack the model step reads. |
| `grill.json` | `grilling` | The validated grill reply. The three markdown files are rendered from it, and factory reads this file back, never the markdown. A revision replaces it. |
| `decisions.md` | `grilling` | Answered questions with `file:line` citations. Low-stakes defaults that follow repo precedent are marked as reversible "You Decide" entries. |
| `refined-acs.md` | `grilling` | Numbered acceptance criteria, each with a check method, then open risks and out-of-scope items. |
| `questions.md` | `grilling` | Open questions, grouped, each with a numbered recommended answer. |
| `mockup.figcraft` | `mockup` | The FigCraft document. Only for a UI ticket. |
| `mockup/` | `mockup` | One PNG export per frame, per saved version, such as `FE-123 v1`. |

`--ref <file>` on `factory refine` copies a reference image into the run folder. The model reads it as visual context. Layers are not rebuilt from the image.

The event log records `mockup_pause`, with the approver, the questions (kind, question and recommended answer) and the mockup's version id, or `null` for a ticket without UI. `mockup_approved` then records the version id, the approver and the client.

## Verifier (FAC-256)

Before any file is written, a deterministic check reads the grill reply. No model is involved in it.

- Every `file:line` citation in `decisions.md` must name a file of the base commit and a line it has. A folder and an empty file have no line.
- For a UI ticket, the acceptance criteria in `refined-acs.md` must name the empty, loading and error states. Each of those words (or its plural) has to be in at least one criterion. Open risks and out-of-scope items do not count. The check looks for the word, not for what the criterion says about it. A state that cannot happen still needs a criterion that says so.

A failed check goes back to the model once, with each bad citation and each missing state. A second failure stops the run `needs_human` as `refine_unverified` (exit 1). The message names them, and none of the four files is written. A `--changes` revision is checked the same way, and the files of the last version stay.

## FigCraft root confinement

The mockup step starts `figcraft-cli mcp` over stdio, with `--headless`, `--automation-read-root` and `--automation-write-root` both set to the run folder. The child process never gets `--automation-allow-server`, so it has no network access. It ends when its stdin closes. When `figcraft-cli` cannot be started or stops early, the run fails with `figcraft_failed` and the next action says to set `figcraft.command` in the config.

Only UI frames are exported. Annotation banners and pop-up descriptions are not part of a mockup.

## Mockup pause and answers

`factory refine` ends with exit 0 and `next_command` set to `factory resume <ticket> --approve` when no question is open. Otherwise `next_command` is null, and the open questions must be answered first.

| Command | Effect |
| --- | --- |
| `factory resume <ticket> --approve [--client <name>]` | Sets the frames of the mockup to `readyForDev` in FigCraft, writes `mockup_approved` with the approver and the client, and moves the run to `approved`. The ticket is not written. |
| `factory resume <ticket> --changes [--note <text>]` | Reads the open FigCraft comments (`comment.list`) and the note, writes the next version (`v2`), exports PNG again, and moves back to `awaiting_mockup_approval`. With no note and no open comment, it exits 2 and nothing starts. |
| `factory resume <ticket>` (no flag) | Refused as `refine_not_resumable`, exit 2. |
| `factory resume --approve` on a run that is not paused | Refused as `not_awaiting_mockup_approval`, exit 2. |

`--approve` and `--changes` do not change a flow A or E run. There they are aliases of `factory approve` and `factory revise`.

## Zero Jira writes

Flow C reads the ticket once. `TicketSource` has no write method, so nothing in flow C can change Jira. The L3 test for flow C uses a recording `TicketSource` and asserts that it records no write. The fake FigCraft server and fake worker mean no test calls a live Jira, a live `gh`, or a paid model.

## Handoff to plan

With an `approved` flow C run, `factory plan <ticket>` takes the criteria from `grill.json`, and hands the planner `decisions.md`, `refined-acs.md`, the approved PNGs and the accepted answers from the run folder. It writes nothing to Jira. A hand edit of `refined-acs.md` does not change the criteria: ask for a change with `factory resume <ticket> --changes --note "..."`. It refuses with exit 2 when the run is not approved (`refinement_not_approved`), when the ticket changed since the run read it (`ticket_changed`), or when an approved file is missing or `grill.json` is missing or invalid (`refinement_incomplete`). A run approved before `grill.json` existed is refused the same way: refine the ticket again. The mockup check still needs `--mockup <file>`. The ticket may name no file: the plan is then refused if its allowed paths reach T2. A ticket that names a T2 path, or has the `epic` label, can be refined and approved, but `factory plan` still refuses it. See [Planning from an approved run](/reference/router#planning-from-an-approved-run-fac-259).

## Related

- [`factory refine`, `factory resume`, `factory plan` in the CLI reference](/reference/cli)
- [`factory resume` in detail](/reference/resume#mockup-pause-flow-c)
- [Run folder layout](/reference/run-folder)
- [Handbook: Flow C](/handbook/flow-c)
- [M8 exit report](/reference/m8-exit-report)
