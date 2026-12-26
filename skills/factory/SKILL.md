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
