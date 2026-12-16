---
title: Daily workflow
description: How to plan a ticket, approve or revise, run it, and record what you did with the draft pull request.
---

# Daily workflow

Run these commands from the checkout of the repository the ticket belongs to. Each success or refusal prints a `Next:` line. With `--json`, the same step is `next_command`, or null when there is nothing to run next.

```mermaid
sequenceDiagram
  participant You
  participant factory
  participant Model as model CLI
  participant GitHub
  You->>factory: factory plan FE-123
  factory->>Model: planner writes plan.md
  factory-->>You: awaiting_approval
  You->>factory: factory approve FE-123
  You->>factory: factory run FE-123
  factory->>Model: write_tests, build, review
  factory->>GitHub: push branch, open draft PR
  factory-->>You: passed
  You->>GitHub: review and merge
  You->>factory: factory outcome FE-123 accepted
```

The diagram is one ticket that you approve and then merge yourself. `FE-123` stands in for your ticket key.

`factory plan FE-123` reads the ticket, chooses the flow, and for flow A writes `plan.md`. When the plan has no blocking question the command exits 0 and the next command is `factory approve FE-123`. When a question is blocking, it still exits 0, prints the questions, and sets no next command. Do not approve that plan. Answer with `factory revise FE-123 --changes "..."`.

Before you approve, read `plan.md` in `~/.factory/runs/<repo>/<ticket>/`. Check the paths it allows, the paths it denies, and the check on every acceptance criterion. A test check is `file::name`. A manual check is something you will confirm yourself, because code will not. `factory approve FE-123` records the hash of that file and does not build. The next command is `factory run FE-123`. `--client <name>` is optional and defaults to `cli`.

A revise runs the planner again on the current plan, prints what changed, and voids the approval. You approve the new file before a run. Two revises are allowed. The third is refused as `revision_limit` and the run becomes `needs_human`.

`factory run FE-123` on an approved plan checks three things before it builds. The approval must still match `plan.md`. The ticket's summary, description, acceptance criteria and status must still match `ticket.json`. The config must still match the repo. Then it installs once in the worktree, writes tests when the plan names them, builds, runs your gates, runs the two code checks, runs the reviewer, and opens one draft pull request. The message names the pull request number, the branch `factory/<ticket>-<run-id>`, and the URL. `next_command` is null. You review that pull request on GitHub and merge it yourself.

If the ticket changed, the command stops as `ticket_changed` and names the fields. The printed next command is `factory plan <ticket>`, but the run is still `awaiting_approval`, so it still holds the one active slot. `factory plan` is then refused as `run_already_active`. Abandon the run first with `factory abandon <ticket>`, then plan again. Resume would continue the old snapshot. It does not re-read the ticket.

If the plan file changed after you approved it, the refusal is `plan_changed_since_approval` and the next command is `factory approve <ticket>`.

After `passed`, record what you decided:

```sh
factory outcome FE-123 accepted
factory outcome FE-123 accepted_with_edits --reason style
```

The outcome is `accepted`, `accepted_with_edits`, `rejected` or `abandoned`. A reason is required except for `accepted`. The reason is `style`, `tests`, `behaviour`, `scope`, `incomplete` or `superseded`. The next command is `factory status FE-123`. This row is how you remember the result. It does not merge the pull request, and it does not write to Jira.

`factory status FE-123` is the command to run whenever you are unsure. It only reads. The `Next:` line under the table is the step to follow. `interrupted` and `config_drift` are the exceptions on the lifecycle page: their stored next line is not the command that continues the run.

Details: [The factory command](/reference/cli), [Plan contract](/reference/plan-contract), [Review](/reference/review).
