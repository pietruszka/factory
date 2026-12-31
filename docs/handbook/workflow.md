---
title: Daily workflow
description: How to plan a ticket, approve or revise, run it, and record what you did with the draft pull request.
---

# Daily workflow

Run these commands from the checkout of the repository the ticket belongs to. Each success or refusal prints a `Next:` line. With `--json`, the same step is `next_command`, or null when there is nothing to run next. A successful `--json` command leaves stderr empty. A failure still prints the message there.

```mermaid
sequenceDiagram
  participant You
  participant factory
  You->>factory: plan
  factory-->>You: awaiting_approval
  You->>factory: approve and run
  factory-->>You: passed
  You->>factory: outcome
```

The diagram is one ticket that you approve, run, and then record. `FE-123` in the steps below stands in for your ticket key.

`factory plan FE-123` reads the ticket, chooses the flow, and for flow A, E or H writes `plan.md`. Flow F is refused and the next action names `factory review <PR>`. That command reads the pull request and its ticket, runs your gates on its head and has the reviewer mark each acceptance criterion met or unmet. A second model then keeps, marks as low confidence or drops each finding; dropped ones are listed only in `report.md`. It then writes `review.md` in the run folder and copies it to your clipboard. It posts nothing: you read the draft and post it yourself. When the plan has no blocking question the command exits 0 and the next command is `factory approve FE-123`. When a question is blocking, it still exits 0, prints the questions, and sets no next command. Do not approve that plan. Answer with `factory revise FE-123 --changes "..."`.

When `factory plan` says the ticket needs flow C, or you want to refine any other ticket first, run `factory refine FE-123` and read `questions.md` in the run folder. A UI ticket also gets a mockup under `mockup/` there; it needs `figcraft-cli`, and `--ref <file>` adds a reference image. The run then waits as `awaiting_mockup_approval`, for as long as you like, and costs nothing while it waits. To change something, comment on the mockup in FigCraft and save it, or write a note: `factory resume FE-123 --changes --note "..."` makes the next version and waits again. `factory resume FE-123 --approve` approves it and accepts the recommended answers. Then run `factory plan FE-123`. It plans from the approved decisions, criteria and mockup PNGs in the run folder. It refuses a run that is not approved, and a ticket that changed since the refinement; then run `factory refine` again. The mockup check still needs `--mockup`.

Before you approve, read `plan.md` in `~/.factory/runs/<repo>/<ticket>/runs/<runId>/`. Check the paths it allows, the paths it denies, and the check on every acceptance criterion. A test check is `file::name`. A manual check is something you will confirm yourself, because code will not. `factory approve FE-123` records the hash of that file and does not build. The next command is `factory run FE-123`. `--client <name>` is optional and defaults to `cli`.

A revise runs the planner again on the current plan, prints what changed, and voids the approval. You approve the new file before a run. Two revises are allowed. The third is refused as `revision_limit` and the run becomes `needs_human`.

`factory run FE-123` on an approved plan checks three things before it builds. The approval must still match `plan.md`. The ticket's summary, description, acceptance criteria and status must still match `ticket.json`. The config must still match the repo. On flow A it then installs once in the worktree, writes tests when the plan names them, builds, runs your gates, runs the two code checks, runs the reviewer, and opens one draft pull request. On flow E it installs, then proves the bug before it builds: the builder writes the planned test, and factory runs that one test with `gates.test_one`. When it fails, the same build follows. When three attempts do not fail, the run stops as `cannot_reproduce` and asks for more information. Flow H is like flow A without the test-writing step: your existing tests decide. The message names the pull request number, the branch `factory/<ticket>-<run-id>`, and the URL. `next_command` is null. You review that pull request on GitHub and merge it yourself.

If the ticket changed, the command stops as `ticket_changed` and names the fields. The printed next command is `factory plan <ticket>`, but the run is still `awaiting_approval`, so it still holds the one active slot. `factory plan` is then refused as `run_already_active`. Abandon the run first with `factory abandon <ticket>`, then plan again, or run `factory plan <ticket> --replace` once. Resume would continue the old snapshot. It does not re-read the ticket.

If the plan file changed after you approved it, the refusal is `plan_changed_since_approval` and the next command is `factory approve <ticket>`.

After `passed`, record what you decided:

```sh
factory outcome FE-123 accepted
factory outcome FE-123 accepted_with_edits --reason style
```

The outcome is `accepted`, `accepted_with_edits`, `rejected` or `abandoned`. A reason is required except for `accepted`. The reason is `style`, `tests`, `behaviour`, `scope`, `incomplete` or `superseded`. The next command is `factory status FE-123`. This row is how you remember the result. It does not merge the pull request, and it does not write to Jira.

`factory status FE-123` is the command to run whenever you are unsure. It only reads. The `Next:` line under the table is the step to follow. `interrupted` and `config_drift` are the exceptions on the lifecycle page: their stored next line is not the command that continues the run.

Details: [The factory command](/reference/cli), [Plan contract](/reference/plan-contract), [Review](/reference/review).
