---
title: Review (FAC-77)
description: A read-only reviewer reads the plan and the diff after the verifiers, returns a verdict that code checks, and sends changes back to the builder within the fix limit.
---

# Review (FAC-77)

After the verifiers pass, `factory run` runs a second model on the diff. The pure check is in `src/review/verdict.ts` and the loop is in `src/run/reviewing.ts`. There is no new `factory` command.

## The review step

The reviewer runs in phase `reviewing`, on `models.reviewer`, as step `review-1`. The step is read-only: role `reviewer` may change nothing, and a changed file is `review_breach` (exit 3). See [Write scope](/reference/write-scope).

Right before each review step starts, factory saves the worktree's diff to `evidence/diff.patch` again (`saveEvidence` in `src/run/evidence.ts`). The reviewer therefore reads the code as it is at that moment, also when a fix step was killed or crashed, or the worktree was edited by hand, before `factory resume`. A diff that cannot be saved stops the run `needs_human` as `evidence_diff_failed`, and no reviewer starts.

The prompt names the approved plan, `runs/<runId>/evidence/diff.patch`, and each acceptance criterion with its check. On flow E it also names the reproduction test. The reply is JSON: a verdict (`approve` or `changes_requested`), one status (`met` or `unmet`) per criterion, and findings. A finding has a severity (`blocking` or `minor`), a file, a line and a text.

A reply that is one JSON verdict, a verdict after leading prose, or a verdict inside one `` ```json `` fence, is a verdict. A reply with no JSON object, or JSON that is not a verdict, is malformed. The step is retried once; a second failure stops the run `needs_human` as `review_stopped`.

With several plan parts, each part has its own review before it is committed. The prompt names the part, `diff.patch` holds the changes since the previous part's commit, and the criteria are those of the part. After the last review `diff.patch` is saved once more with the changes of the whole run. See [A plan with several parts](/reference/run-state#a-plan-with-several-parts-fac-329).

## The consistency check

Code checks the verdict. Each of these makes the outcome `changes_requested`, whatever the model said:

- An approve with a blocking finding.
- An approve that leaves a plan criterion `unmet` or missing.
- A finding with no file or no line.

A criterion in the reply that the plan does not have is ignored.

## What is stored

`runs/<runId>/review.md` is rewritten each round (mode 0600). It holds the verdict the model returned, the outcome after the check, each overridden problem, a status per criterion, and the findings.

One `review` event per round stores `verdict`, `outcome`, `problems` and `findings`, in that order, and also stores `step` (`review-<n>`) and `attempt`. An older row omits `findings` and leaves both columns null. `review.md` is still overwritten each round. For a flow F run the inspector shows `review.md` on the [Review tab](/reference/inspect#flow-f-review). Findings on the Outputs card come from the event. A review event with no `findings` key shows `findings not recorded`. A finding with no severity, file, or line shows `not recorded` for that field. No review event, or a payload the card cannot read, shows the empty panel. One check row per plan criterion has gate `review` and item `ac-<n>`. See [Event log](/reference/event-log).

## Changes requested

A changes-requested outcome goes back to the builder as `review-fix-1`, `review-fix-2` and so on, up to `caps.<flow>.fix_loops` (2 by default), in `reviewing`. The loop is `runFixLoop` in `src/run/fix-loop.ts`. The loop kind is `review`. Each fix step writes `runs/<runId>/evidence/diff.patch` again as soon as it ends. Every configured gate and the verifiers then run again, in the same phase, and a failure there is the next return to the builder. A passing recheck starts the next review round.

A return past the limit is `review_failed` (exit 1). The run is `needs_human`, and the report names the blocking findings or the first problem. A fix step that stops is `review_fix_breach` (exit 3) or `review_fix_stopped` (exit 1).

## When the review approves

After a consistent approve the [explorer](#the-explorer) checks the acceptance criteria in the running app. The run then moves to `opening_pr`. Factory commits, pushes, and opens one draft pull request. The run becomes `passed` and `factory run` exits 0. See [Ports](/reference/ports#code-host).

### The explorer

`explore-1` runs in phase `reviewing`, after the approval and before the draft pull request, so it sees the final code (`runExploring` in `src/run/exploring.ts`). It runs on flows A, E and H when the repo config has `ui` and the run has a mockup or changed a file that matches `ui.paths`. Otherwise it is skipped, and the `explorer` event holds the reason.

```mermaid
sequenceDiagram
  participant E as exploring.ts
  participant D as dev-server.ts
  participant B as browser-session.ts
  participant M as model
  E->>D: startDevServer
  E->>B: openBrowserSession
  loop until every criterion has a verdict, or a limit
    E->>B: snapshot
    E->>M: path of the prompt file: open criteria, what was done, a page per action
    M-->>E: JSON with blocks, actions and verdicts
    loop each block, from the start page, until an action fails
      E->>B: click, type, press a key or navigate
      E->>B: snapshot, before the next action
    end
  end
  E->>B: close
  E->>D: stop
```

Factory drives the browser. For each model call it writes the open criteria, what was done and the page as text, after each action of the last reply, to `prompts/explore-1-round-<n>.md` in the run folder, redacted and mode 0600, and the model gets only that path. So no page text or typed text is in a process argument. A later attempt writes `explore-1-<attempt>-round-<n>.md`. The model answers with JSON: the next actions and any finished verdicts. The role `explorer` may change nothing, and the write-scope check covers the whole step, so a file that the dev server writes in the worktree counts too. Such a change is `explore_breach` (exit 3).

- **Scenario.** The model plans the checks of all open criteria in its first reply, as blocks of at most 10 actions. A block may cover several criteria, and no more blocks run than there are open criteria. Each block opens `ui.url` first. Nothing clears what the app saved before, so the model is told to give each block its own items. A failed action ends its block, and the next one still runs. An action names its element by role, name and position, so it can use one that is not on the page yet. A reply can also have up to 10 actions that go on from the page as it is, which run before its blocks and may use refs.
- **Pages.** The next prompt shows the page after each action, so the model judges in the next call. The pages of earlier replies of the same attempt stay in it. The last page is cut at 20,000 characters and is the only one with refs. The pages before it share 60,000. One that is longer than its share shows only the lines that its action changed. The prompt tells the model to open no other file; nothing enforces that.
- **Verdicts.** `seen`, `not seen`, `broken` or `not checkable`, one per criterion, final once given. They are advisory: `broken` does not stop the run and does not change the review.
- **Login.** The model answers `"login": true` when the open criteria are behind a login page. That is not a verdict and not a failure: the attempt ends `ok`, and the run stops `needs_human` as `explore_stopped` with a [login window](/reference/resume#a-login) open. A cap of the run that is reached in the same round wins, and no window opens. A [saved login](/reference/ports#login-window) is used from the start.
- **Limits.** 15 model calls, 10 minutes and $1.50 per run, set with [`explorer`](/reference/factory-config#settings-in-either-file). At a limit with a criterion open, the run stops `needs_human` as `explore_stopped` before the draft opens, and no `explorer` event is stored. The next action names `factory resume <ticket>`, which checks the open criteria with fresh limits, and `factory resume <ticket> --skip-explorer`. The explorer's cost also counts against the run's own cap, or that of the last [part](/reference/caps), so when less than `explorer.usd` is left there, the first command has a `--cap`. A limit that comes with the last verdict stops nothing. The dollar limit needs a cost that the CLI reports or that `rate_table` can price; a call that reports neither cost nor tokens adds nothing. The run's own caps still stop the run.
- **Failures of the explorer itself.** A browser that does not start or stops answering, a taken port, a dev server that does not answer, or a reply that is not valid is retried once. The retry keeps the verdicts and has what is left of the limits. A first attempt that failed and used all the minutes before any model call counts as a failure, not as a limit. A second failure stops the run `needs_human` as `explore_stopped`, and the next action names `factory resume <ticket>` and `factory resume <ticket> --skip-explorer`.
- **Port.** While another factory run uses `ui.port`, the explorer waits before its step starts ([the port lock](/reference/ports#ui-browser)).
- **Resume.** `factory resume` does not repeat the approved review. It goes on with the criteria that have no verdict, with fresh limits of the explorer; the run's own caps still hold. `--from explore` checks every criterion again, and `--skip-explorer` gives the open ones `not checkable` with the note `skipped by --skip-explorer`. See [factory resume](/reference/resume#a-stop-in-the-explorer).
- **Evidence.** `runs/<runId>/explore/` holds `steps.json`, the browser trace, and a video when Playwright's ffmpeg is installed. `steps.json` is redacted. It lists the actions that Factory ran, each with its attempt, round, result and place in the video, the verdicts so far, the recording or the failure of each attempt, and the limits and usage of the check ([fields](/reference/run-folder#explore-steps-json)). It is written again after every round. A later attempt keeps its trace and video in `attempt-<n>/`. The `explorer` event names the files of this check. They stay on your machine.

The model is `models.explorer`, or the reviewer's when that is not set. The whole step is one `usage` event.

### The draft pull request

The title is `<ticket>: <summary>`. The body has the first paragraph of the plan, the acceptance criteria with the verifier and review result, the gates and the review. A run with a mockup also has `## UI screenshots`: the paths of the mockup and of the last screenshot in the run folder, and the mockup check's result. The images stay on your machine, so they do not show on GitHub.

The [explorer](#the-explorer) shows in three places, all from the latest `explorer` event, when no review came after it:

- **The `explorer` column** of the criteria table: the verdict and its note, `skipped` when the check did not run, or `no result` when there is no such event, for example after `--from opening_pr`. The verdicts of a check that did not finish are only in `steps.json`. The note is model text, so it is put in a code span, with a backtick shown as `'` and a `|` as `¦`.
- **A GitHub warning** under the title that names each `broken` criterion. The draft still opens.
- **`## Explorer`**: the paths of `steps.json`, the trace and the video in the run folder (only the files that were written), or the reason for a skip. Nothing is uploaded.

On flow H the title and the commit are `chore(<ticket>): <summary>`.

On flow E the title and the commit are `fix(<ticket>): <summary>`, and the body starts with two more sections (`src/run/opening-pr.ts`):

- **Root cause.** The `root_cause` from the builder's reply.
- **Regression test.** The `repro.test` reference, the exit code and attempt when it failed on the base commit, and the result of `repro-green` with the fix.

#### A stack with one draft per plan part (FAC-330)

A plan with [several parts](/reference/run-state#a-plan-with-several-parts-fac-329) opens one draft per part, after the check of the whole plan (`runOpeningPr` in `src/run/opening-pr.ts`).

```mermaid
flowchart LR
  P["push every part branch\n...-part-1, -part-2, -part-3"] --> O["openDraftPr, bottom first\ndraft_pr with its part"]
  O --> L["linkStack\npr_stack"]
  L -->|"linked, or no stacks (404)"| D["report.md, passed"]
  P -->|"failed"| N["needs_human"]
  O -->|"failed"| N
  L -->|"failed"| N
  N -->|"factory resume"| P
```

The diagram shows the order of the calls and where a failure stops. A resume starts at the push again and keeps what is there.

- **Branches.** `factory/<ticket>-<run-id>-part-<n>` holds the commit of part `n` and the ones before it. Part 1 targets `base_branch`, and each next part targets the branch of the part before it.
- **Title and body.** The title is `<ticket>: <part title> (part 2 of 3)`. The body adds the goal of the part and the list of all parts. The criteria, gates and review are those of that part. The UI screenshots are only in the last one, because the mockup is checked once.
- **The link.** One `CodeHost.linkStack` call links them as a [GitHub stack](https://docs.github.com/en/pull-requests/how-tos/stacked-pull-requests). When the host answers that the repository has no stacks, the run still passes, and the command output and `report.md` say that the drafts are not linked.
- **After a failure.** The run stops `needs_human`. `factory resume` opens only the drafts that are missing, and keeps a stack that already holds them all. What you changed by hand in the worktree goes into one more commit on the last branch.
- **After that** factory leaves the stack alone: it does not merge, approve or rebase it.

The build step of flow E must end its reply with JSON that holds `root_cause`: one paragraph, 1 to 600 characters, no line break. `rootCauseRuntime` (`src/run/root-cause.ts`) reads it. A missing or bad value sends the step back once. A second one stops the run `needs_human` as `root_cause_missing`, and `factory resume` asks again. A good value is stored as a `root_cause` event. A later fix step does not change it.

`factory resume` re-enters the review when the run stopped in `reviewing`. See [factory resume](/reference/resume).
