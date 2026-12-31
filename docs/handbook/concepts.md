---
title: Core concepts
description: The words factory uses for a run, a plan, a worktree, a stop, and the checks around a change.
---

# Core concepts

A run is one pass over one ticket, from the first check until `passed` or a stop. A step is one worker call inside that run. A finished step is not started again when you resume. A phase is where the run sits while it is still going: `preflight`, `routing`, `planning`, `awaiting_approval`, `building`, `gating`, `verifying`, `reviewing`, `opening_pr`. A stop status means it is waiting for you, or that it cannot continue.

```mermaid
flowchart TD
  subgraph home["~/.factory"]
    direction TB
    config["config.yaml and repos/name.yaml"]
    runs["runs/repo/ticket"]
    files["runs/runId: plan.md, ticket.json, prompts, evidence, report.md"]
    config --> runs --> files
  end
  subgraph cache["~/.cache/factory/worktrees"]
    tree["repo/ticket/run-id"]
  end
  checkout["Your checkout stays as it was"]
  home --> cache --> checkout
```

The diagram is where the files live. Set `FACTORY_HOME` and the same folders sit under that home, with the worktrees under its `cache` directory. The run folder is never inside your checkout.

Before any model call, preflight checks Node and git, loads the config, and checks that the lockfile and the gate commands still match the repo. A mismatch is `config_drift`. A model id the CLI does not list, or a protected folder when a role uses OpenCode, refuses the run. Planning does not install dependencies. The install command runs once, in the worktree, after you approve and `factory run` starts building.

A flow is the kind of work. A is a small story. E is a bug: `factory plan` accepts it at T0 or T1, and after approval `factory run` first proves the bug: the builder writes the planned test, and code checks that it fails on the current source. Only then does the build start. From that moment no step can change the test, and the fix counts only when that test and all your other tests pass. After three attempts without that failure the run stops as `cannot_reproduce`. A bug that needs a deployed app or another repository (a label such as `needs-env`, a phrase such as `only on staging`, or links to two repositories) stops as `needs_human` before anything is spent, unless you attach evidence: a HAR file, one JSON response, a console log or flag values, with `factory plan <ticket> --evidence <file>`. The reproduction test then replays that file on your machine and calls no deployed app. C is refinement: a ticket with empty or vague acceptance criteria, an open question, or a UI change without an approved mockup needs it before it can be built, so `factory plan` refuses it. `factory refine <ticket>` questions such a ticket, or any other you choose, once: `decisions.md`, `refined-acs.md` and `questions.md` in the run folder hold the answers it found in your code, the sharper criteria and the questions left for you, each with a recommendation. It changes nothing in Jira. F is a read-only review: `factory plan` refuses it and the next action names `factory review <PR>`. H is a small chore, such as a patch or minor dev dependency bump or a lint autofix, and is accepted only at T0. A major bump, a runtime dependency or a new package is refused. A chore that names only the manifest and lockfiles, or no path, is T0. A tier is how risky the paths in the ticket look. T0 and T1 may proceed. T2 is refused. The lists are `risk_tiers` in the repo config. A path that matches no list is treated as T2, and so is a ticket that names no path, except a flow H chore or a ticket with an approved flow C run. The plan of that last one is checked instead: it cannot be approved when a path it may change is T2.

One ticket has at most one run that is still open. `passed`, `approved`, `refused`, `breach` and `abandoned` are the ones that free that slot. Two runs of different tickets can build at the same time when they are in different repos, or when the paths in their plans do not overlap. Overlap is refused as `worktree_overlap`, and a third building run as `worktree_busy`. There is no queue. Only a run that is building, from the start of the build to its draft pull request, holds files. You can plan any ticket at any time, and a run that waits for you or has stopped blocks no other ticket. If another ticket builds on the files of a stopped run, `factory resume` is refused until that ticket has finished.

`plan.md` is the contract you approve. Its front matter names the paths the change may touch, the paths it must not, and one check for every acceptance criterion: a test named `file::name`, or a manual check. The plan for a bug also names the new test that will reproduce it and how, so you approve the reproduction before any code is written. The plan of a large story can list several parts, each with its own paths and criteria. `factory plan` then shows the number of parts and the most the run may cost, so one approval covers both. `factory run` then builds, checks, reviews and commits one part after another, and opens one draft pull request per part. Each one builds on the one before it, and factory links them as a GitHub stack. Review and merge them from the bottom up. When the repository has no stacks, the output and `report.md` say that they are not linked. When a part fails, the finished ones stay committed in the worktree and `factory resume` goes on with the failed part. A blocking question means the plan is not approvable. `factory approve` stores a hash of that file. If the file changes later, the approval no longer counts and you approve again. `factory revise` sends the plan back to the planner. Two revisions are allowed. The approval is voided, and the third revise stops as `needs_human`.

The worktree is the checkout the run edits. It is created from a pinned commit, under the cache, with a detached HEAD. Your own branches and working tree stay as they were. A linked worktree does leave git's bookkeeping under your repo's `.git/worktrees` until the worktree is removed. Factory writes no file into your working tree. The branch you will see on the pull request is `factory/<ticket>-<run-id>`, with `-part-<n>` at the end for a plan with several parts, pushed only when the draft opens.

Write scope is the set of worktree paths a role may change. The planner may change `plan.md` and nothing else. The builder may change the worktree except protected paths, and the tests it wrote are then frozen. The reviewer may change nothing. A write outside that scope is a breach: the stray edit is put back, the run stops, and it cannot be resumed. The process exits 3.

After the build, your own gate commands run: lint, typecheck, test, and build or e2e when you set them. Then two code checks run, with no model: the diff must stay inside the plan, and every acceptance criterion must be covered. On a bug a third one runs: the reproduction test is unchanged and passes now. Then a read-only reviewer reads the plan and the diff. A failed gate, verifier or review goes back to the builder, twice for each by default (`caps.<flow>.fix_loops`). The next failure stops as `needs_human`.

A cap is the dollar limit and the time limit on one run. Hitting either stops the run and keeps the worktree. Flow A starts at $5 and 30 minutes. Cost is `reported` when the model CLI sent a dollar figure, and `estimated` when factory priced reported tokens from `rate_table`. A step that reports neither stops as `cost_missing`. Nothing is stored as a silent zero.

`report.md` in `runs/<runId>/` is the note you read after a stop. It names the artifacts the flow required and, when the stop wrote one, the next action. Factory saves each prompt under `runs/<runId>/prompts/`. A cursor-agent or opencode step also saves a redacted conversation log under `runs/<runId>/conversations/`. The inspector shows that log on the step's Conversation tab. A build step also saves each browser PNG under `runs/<runId>/evidence/screenshots/`. `factory clean` removes eligible worktrees and leaves those files.

On a chore (flow H) there is a third check: the lockfile may change only for the packages that the ticket and the plan goal both name, and for what they depend on. Without `gates.build` the report says that the build was not checked.

For a UI ticket you can attach the mockup you approved, with `factory plan <ticket> --mockup <file.png>`. Factory keeps a copy in the run folder. After the build it starts your `ui.dev_server` on `ui.port`, takes a screenshot of `ui.url` at the mockup's size with the installed Chrome, saves it in the run's `verify/` folder and stops the server. The run stops as `needs_human` when the repo config has no `ui` block, the port is taken or the screenshot fails. It then compares the two images in a 4 by 4 grid. A region where more than 2% of the pixels differ goes back to the builder, within the same limit as the other checks, and then the run stops as `needs_human` with no pull request. The `verify/` folder holds both images and a copy with the differences in red. When another ticket is using the port for its own check, this one waits for it, and the wait counts toward the time limit of the run. No vision model looks at the images yet, and `report.md` says so. Without a mockup the report says the check was skipped.

When the review approves a UI change, the explorer uses the app before the draft opens. A change counts as UI when the ticket has a mockup, or when a changed file matches `ui.paths` in the repo config. Factory starts your `ui.dev_server` again. A model plans the checks, Factory runs them in the installed Chrome without it, and the model then says from the pages for each acceptance criterion whether it was `seen`, `not seen`, `broken` or `not checkable`. This is advice: a broken criterion does not stop the run. The check ends after 15 model calls, 10 minutes or $1.50, whichever is first. If a criterion is still open then, the run stops as `needs_human` and waits for you: `factory resume <ticket>` gives the explorer the same limits once more. When the explorer itself fails twice, for example because the port is taken, the run stops as `needs_human`: fix the cause, then `factory resume <ticket>`, which goes on with the criteria that are left. `factory resume <ticket> --skip-explorer` opens the draft without them.

When the app asks for a login, the run also stops as `needs_human`, and Factory leaves a Chrome window open on the login page. Log in with a test account, not your own, because the app runs code that the builder just wrote. Leave the window open and run `factory resume <ticket>`. Factory closes the window, keeps the login on your machine and uses it for later runs of that repo until it expires. The wait costs no run time, but the dev server keeps its port until you resume, kill or abandon the run.

The draft pull request has the verdict of each criterion, a warning at the top for a `broken` one, and the local paths of the steps, the trace and the video. Nothing is uploaded. See [the draft pull request](/reference/review#the-draft-pull-request).

A test acceptance criterion is checked against `gates.test_report` in the repo config, a path to a test report relative to `gates_cwd`. If you leave that key unset and the plan has a test criterion, verifying stops at once as `needs_human` and tells you to set `gates.test_report`. A manual criterion does not need the report.

Details: [Run folder](/reference/run-folder), [Worktrees](/reference/worktrees), [Write scope](/reference/write-scope), [Plan contract](/reference/plan-contract).
