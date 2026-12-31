---
title: What factory is
description: What the factory command does on your machine, what it never does, and what works today.
---

# What factory is

Factory takes one Jira ticket and works toward one draft pull request. You read the plan and approve it. You review the draft and merge it. The command runs on your machine, with the model CLI named in your config. It does not call a hosted factory service.

```mermaid
flowchart TD
  ticket["Jira ticket, read with acli"] --> plan["factory plan"]
  plan --> wait["awaiting_approval"]
  wait --> next["factory approve, or factory revise"]
  next --> run["factory run"]
  run --> pr["Draft pull request"]
  pr --> you["You merge"]
```

The diagram is the path that works today. `factory run` on a ticket that has no run plans it and stops at `awaiting_approval`, the same as `factory plan`. Building starts only after you approve.

While a run is going you mostly wait. You step in when the plan is ready, when a stop needs a decision, and when the draft pull request is open. The commands for that are `factory plan`, `factory approve`, `factory revise`, `factory run`, `factory status`, `factory resume`, `factory kill`, `factory abandon` and `factory outcome`. `factory inspect` only opens the local page. A flow A run stops at $5 or 30 minutes unless you raise that cap yourself. Nothing raises it for you.

A stop is not a crash you ignore. The run keeps its worktree and its run folder, and it still occupies the one slot for that ticket until you resume it or abandon it. `passed`, `approved`, `refused`, `breach` and `abandoned` are the statuses that free the slot. The lifecycle page says what each status is asking you to do.

Factory never merges a pull request, never approves one, and never writes to Jira. It reads the ticket with `acli` and opens the draft with `gh`. You sign in to both yourself. A run that finishes is `passed`. The draft is open, and a later `factory run` for that ticket refuses and names the pull request.

Flow A or E at tier T0 or T1 is accepted, and so is flow H at T0. Flow A is a small story. Flow E is a bug: after approval, `factory run` must first see the planned test fail on the current code, and then it builds. T0 and T1 are path lists in the repo config. A ticket that lands on T2 is refused before work starts. Flow F is refused and the next action names `factory review <PR>`. Flow H is a small chore, accepted at T0: a patch or minor dev dependency bump, or a lint autofix. A major bump, a runtime dependency or a new package is refused. Flows D and G are refused too, and so is a ticket with the `epic` label. A ticket with empty or vague acceptance criteria, an open question, or a UI change without an approved mockup needs refinement first (flow C). It is refused, and the next command is `factory refine <ticket>`. `factory baseline` and `factory compare` are not commands.

The inspector is a read-only page on `127.0.0.1`. It shows runs already on disk. It does not start work, stop a run, or approve a plan.

The rest of this handbook is the order to read it in. Install is the tools and the to-do sample that ships with the repo. Concepts is the folders and the words. The lifecycle page is every status and the command that follows it. The workflow page is those commands in the order you type them. Later pages cover the inspector, cost and config, what to do when a run stops, and a short glossary. The long requirements page describes flows that are not built. When it and this handbook disagree, follow the handbook: it describes the command you can run today.

The edit does not happen in your checkout. Each run gets its own git worktree under the cache folder. The plan, the prompts and the report live under `~/.factory`, in one folder for that repo and ticket. Global choices, including which model each role uses, live in `~/.factory/config.yaml`. The repo file next to it names the install command, the gates and the tier lists. Factory stores the prompt it sent. It does not store the model's raw reply.

Details: [The factory command](/reference/cli), [Router](/reference/router).
