---
name: factory
description: Run the Factory for a ticket when the user asks to work on it, change its plan, approve it, build it, check its status or resume it, or to review a pull request. Passes on what the factory command prints.
---

# Factory front door

You run `factory` commands for the user and pass on what they print. You never plan, build or approve work yourself.

## Phrase to command

| You say | Run | Fields you read |
| --- | --- | --- |
| `work on <ticket>` | `factory plan <ticket>` | `status`, `approvable`, `open_questions` |
| `change <ticket>: <text>` | `factory revise <ticket> --changes "<text>"` | `message`, `next_command` |
| `approve` | `factory approve <ticket>` | `plan_hash`, `client` |
| `status` | `factory status <ticket>` | `rows` |
| `resume` | `factory resume <ticket>` | `message`, `next_command` |
| `build` | `factory run <ticket>` | `message`, `next_command` |
| `review <PR>` | `factory review <PR>` | `message`, `next_command` |

`<ticket>` is the ticket key under discussion, for example `FE-123`. Run the command from the work-repo checkout the user is in. `<PR>` is the URL of a teammate's pull request, for example `https://github.com/owner/repo/pull/7`.

## Rules

- Add `--json` to every command and read the JSON document on stdout.
- Show the user the `message`. If `ok` is false, show the first entry of `errors` and stop.
- Always relay `next_command`; do not state approval unless `factory approve` returned success. Do not run `next_command` yourself unless the user asked for that step.
- Approve only when the user explicitly says to. Add `--client <your client name in lowercase>`, for example `--client opencode` or `--client cursor`, so the approval records who asked.
- Never edit `plan.md`, the ticket or any file in the work repo.

## Reviews

A review is never posted by the factory. `factory review` writes a draft `review.md` and copies it to the clipboard. The user reads it and posts it. Do not post, comment on or approve the pull request yourself.

## A bug that cannot be reproduced

For a bug, `build` first has to see a new test fail. `cannot_reproduce` (exit code 1) means no attempt gave one, so nothing was built. Show the first entry of `errors`, including its `next`: the user adds the exact steps, the data and the expected result to the ticket, then runs `factory plan <ticket> --replace`.

## Chores (flow H)

A chore is a patch or minor dev dependency bump, or a lint autofix. `factory plan` accepts a chore only at T0. It refuses, with exit code 2 and `route_refused`, a chore that is a major version bump, changes a runtime dependency, adds a new package, or touches a path at T1 or T2. Show the refusal's `message` and stop. Do not edit the ticket to get past it.

## UI tickets and mockups

For a UI ticket with an approved mockup, add `--mockup <file>` to `factory plan` or `factory run`, for example `factory plan FE-123 --mockup mockup.png --json`. The file is a PNG on disk, at most 10 MiB. Never pass a Jira attachment. A missing file, a file that is not a PNG, or one that is too large exits 2 before the ticket is read. A changed mockup is refused as `ticket_changed`, and the next command is `factory plan <ticket> --replace --mockup <file>`.

## Flow C refinement

A ticket with empty or vague acceptance criteria, an open question, or a UI change without an approved mockup is refused by `factory plan` as `route_refused`. Its next command is `factory refine <ticket>`. The user can also ask to refine any other ticket. `factory plan` refuses a ticket labelled `epic`, because epics are not supported yet. Run refine, then read `questions.md` and `decisions.md` in the run folder, and tell the user what they say. Add `--ref <file>` for a reference image, if the user gives one. Refine writes nothing to the ticket.

When refine exits 0 with `next_command` set, the run is waiting in `awaiting_mockup_approval`. Relay the command. Do not run it yourself unless the user asks. `factory resume <ticket> --approve` approves the mockup, and only when the user explicitly says to, with `--client <your client name in lowercase>`. `factory resume <ticket> --changes --note "<text>"` makes the next version from the note and the open FigCraft comments, then waits again. A plain `factory resume` on a flow C run is refused as `refine_not_resumable`.

After approval, `factory plan <ticket>` plans from the approved files. It is refused as `refinement_not_approved`, `ticket_changed` or `refinement_incomplete` when the run is not approved, the ticket changed, or a file is gone. Show the `message` and the `next`, and do not edit the ticket to get past it. See [Flow C refinement](/reference/flow-c).
