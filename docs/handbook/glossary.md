---
title: Glossary and FAQ
description: The words an end user needs, and the short answers to the questions that come up on a first run.
---

# Glossary and FAQ

These are the words the command uses. The same words appear in the requirements page, which also describes flows that are not built. The definitions here are the ones that match the command today.

A **run** is one pass over a ticket, from the first check until `passed` or a stop. A **step** is one worker call inside that run. A finished step is not started again when the run continues. A **phase** is where a run sits while it is still going. Flow A uses `preflight`, `routing`, `planning`, `awaiting_approval`, `building`, `gating`, `verifying`, `reviewing`, `opening_pr`. Flow E adds `reproducing` after `awaiting_approval`. A stop is a status that is not a phase and is not `passed`. `passed` means the draft pull request is open.

A **flow** is the kind of work. A is a small story. E is a bug and is accepted at T0 or T1. F is a read-only review and is refused toward `factory review`. H is a small chore and is accepted only at T0. A **tier** is how risky the paths look. T0 and T1 may proceed. T2 is refused. The lists are `risk_tiers` in the repo config.

A **cap** is the dollar limit and the time limit on one run. Hitting either stops the run. A **worktree** is the git checkout the run edits, under the cache, from a pinned commit. Your own checkout stays as it was. A **run folder** is the ticket folder under the factory home. Each run keeps its plan, ticket snapshot, prompts, evidence and report under `runs/<runId>/`.

**Write scope** is the set of worktree paths a role may change. A **breach** is a step that wrote outside that set. The stray edit is put back, the run stops, it cannot be resumed, and the process exits 3.

A **gate** is one of your own commands: lint, typecheck, test, and build or e2e when you set them. A **verifier** is a code check after the gates, with no model: the diff stays inside the plan, and every acceptance criterion is covered. The **reviewer** is a read-only model that reads the plan and the diff after the verifiers. It may change nothing.

The **sandbox** is the to-do sample that `factory dev-init --sample` unpacks under a throwaway home. It is not a work repo. It has no GitHub remote and no Jira project. `todo-v1` brings two scripted tickets and one local pull request of its own.

## Can I run two tickets at once?

One ticket has one open run. `passed`, `approved`, `refused`, `breach` and `abandoned` are what free that slot. Two runs of different tickets can build at the same time when they are in different repos, or when the paths in their plans do not overlap. Overlap is refused as `worktree_overlap`, and a third building run as `worktree_busy`. There is no queue. Only a run that is building, from the start of the build to its draft pull request, holds files. You can plan any ticket at any time, and a run that waits for you or has stopped blocks no other ticket. If another ticket builds on the files of a stopped run, `factory resume` is refused until that ticket has finished. The same ticket in two different repos is allowed, because the slot is per repo and ticket.

## Does factory touch my checkout?

The edit happens in the worktree, which is a detached checkout under `~/.cache/factory/worktrees/<repo>/<ticket>/<run-id>/`. Your branches and working tree are left as they were. A linked worktree does leave git's bookkeeping under `.git/worktrees` until that worktree is removed. Factory writes no file into your working tree. The branch on the pull request, `factory/<ticket>-<run-id>`, is pushed when the draft opens. It is not created as a branch in your checkout.

## Where is the plan?

After a valid plan, `plan.md` is in that run's folder: `~/.factory/runs/<repo>/<ticket>/runs/<runId>/plan.md`. The copy the planner wrote in the worktree is removed. The approval is a hash of the run-folder file, recorded in `plan.approved` and in the event log. `factory status <ticket>` names the run. `factory inspect` opens the same run and, on a plan step, shows the checks and whether the approval still matches.

## Why was my ticket refused?

Flow A or E at T0 or T1, or flow H at T0, is accepted. Flow F is refused and the next action names `factory review`. A chore with a major bump, a runtime dependency or a new package is refused. D and G are refused as well, and so is a ticket with the `epic` label. A ticket that needs refinement first (flow C) is refused with the reason: empty or vague acceptance criteria, an open question, or a UI change without an approved mockup. Tier T2 is refused, and so is a ticket that names no path, because an unmatched path is T2. A ticket with an approved flow C run may name no path: its plan is then checked, and one that reaches T2 cannot be approved. A flow H chore with no path is T0. Empty `risk_tiers` is refused and the next line tells you to run `factory init` from the checkout. Empty acceptance criteria on a chore are not a refusal: the run stops as `needs_human` and prints the questions to answer. A model id the CLI does not list, or Node or git that is too old, is refused before planning gets that far.

Details: [End-to-end flow](/flow#glossary), [Run state](/reference/run-state).
