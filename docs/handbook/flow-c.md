---
title: Flow C refinement
description: How to refine a ticket with factory refine, approve or change its mockup with factory resume, and plan from the approved files.
---

# Flow C refinement

Use flow C when a ticket is not ready to build: its acceptance criteria are empty or vague, a question is open, or a UI change has no approved mockup. `factory plan` refuses such a ticket and names `factory refine <ticket>` as the next command. You can also run `factory refine` on any other ticket you want to think through first, such as a clear one, a large one or an epic. Flow C asks the questions the repo can answer, lists the rest for you, and writes only to the run folder. It writes nothing to the ticket in Jira.

```mermaid
flowchart LR
  T["factory refine FE-123"] --> Q["questions.md, decisions.md, refined-acs.md"]
  Q --> W["awaiting_mockup_approval: waits, no tokens"]
  W -->|"factory resume FE-123 --approve"| A["approved"]
  W -->|"factory resume FE-123 --changes --note"| C["changes_requested: next version"]
  C --> W
  A --> P["factory plan FE-123"]
```

The diagram shows the path through the run. The waiting step costs nothing, and the plan step reads only the approved files.

## The steps

1. Run `factory refine FE-123` from the checkout of the repo. A UI ticket also gets a FigCraft mockup. Add `--ref <file>` to give a reference image.
2. Read `questions.md` and `decisions.md` in the run folder, `runs/<runId>/`. For a UI ticket, open `mockup/` for the PNG of the mockup.
3. Decide:
   - `factory resume FE-123 --approve` approves the mockup and accepts the recommended answers. The frames are marked ready for development in FigCraft.
   - `factory resume FE-123 --changes --note "make the empty-state text larger"` makes the next version, `v2`, from your note and any open FigCraft comment, then waits again. `--changes` with no note and no comment starts nothing.
4. Run `factory plan FE-123` once the run is approved. It plans from `decisions.md`, `refined-acs.md` and the approved PNGs. The criteria come from the data behind `refined-acs.md` (`grill.json`), so editing that file by hand changes nothing: use `--changes --note` instead. The mockup check still needs `--mockup <file>`. The ticket does not have to name a file. If it names none, a plan that would change a T2 path, such as `package.json`, cannot be approved, and the message names the path.

Add `--json` to any command for a machine-readable result, as in the [daily workflow](/handbook/workflow).

## What you can see while it waits

`factory status FE-123` names the status and the next command. A paused run shows `awaiting_mockup_approval`. A run in `changes_requested` is making the next version, so wait for it to return to the pause. An approved run shows `Next: factory plan FE-123`.

`factory inspect` shows the same pause on the run's Refinement tab, read-only, with the PNGs. See [the inspector](/handbook/inspector).

To stop a paused run, use `factory abandon FE-123`, then start again with `factory refine FE-123`.

## What it will not do

- Make every ticket buildable. `factory plan` still refuses an approved ticket that names a T2 path, a chore above T0, and a ticket with the `epic` label.
- Keep a citation the repo does not hold, or a UI ticket whose criteria leave out the empty, loading or error state. The model gets one retry, then the run stops and names what is wrong. Run `factory abandon FE-123`, then `factory refine FE-123` again.
- Plan from a run that is not approved, or from a ticket that changed since the refinement. Both are refused with exit 2. The next action says to resume the run or to run `factory refine` again.
- Write to Jira. Read the [reference page](/reference/flow-c) for the phases, the local files and the FigCraft limits, which keep the mockup inside the run folder.
