---
title: End-to-end flow
description: Intended MVP flow of the Personal Software Factory. Only the CLI shell is implemented so far.
---

# End-to-end flow

This is the MVP flow from the product requirements (draft v0.1, 14 November 2026). This page is the requirements. The factory command, the run folders and `factory inspect` are in this repository. Commands and paths below are the ones in those requirements.

1. [Overview](#overview)
2. [Actors and components](#actors-and-components)
3. [Entry points](#entry-points)
4. [Routing](#routing)
5. [Plan and approval](#plan-and-approval)
6. [Build and verify](#build-and-verify)
7. [Outputs](#outputs)
8. [Flow F (review only)](#flow-f-review-only)
9. [Stop conditions](#stop-conditions)
10. [Run folders and inspect](#run-folders-and-inspect)
11. [Measuring the factory](#measuring-the-factory)
12. [Glossary](#glossary)

<a id="overview"></a>

## 1. Overview

A local CLI takes one Jira ticket or one teammate pull request and returns a draft PR or a draft review, plus a run report. The Developer approves the plan and merges.

Pipeline control is ordinary code. The requirements describe that code as TypeScript or Python. Agents do work only inside a single step, through one swappable CLI adapter.

The factory never merges, never approves, never posts review comments, and never writes to Jira.

| Does | Does not |
| --- | --- |
| Turn T0/T1 small stories, bugs, and limited chores into draft PRs with a run report | Merge, approve, post review comments, or write to Jira |
| Draft acceptance-criteria reviews of teammates' PRs for the Developer to post | Auto-merge at any tier |
| Record cost, time, gate results, and human minutes for every run | Large-story splitting, parallel swarms, or multi-repo builds |
| Enforce gates, verifiers, write scope, and caps in code | Mockup creation, or API-contract work |
| Call every worker through a CLI (`agent`, `opencode`, Copilot CLI) | A vendor SDK or API as a worker |
| Prove a factory change with an eval set and canaries | Self-modifying prompts or skills with no eval gate |

MVP flows are A (small clear story), E (bug or regression), F (review a teammate's PR), and H (limited chores). The router refuses everything else.

```mermaid
flowchart TB
  IN["Jira ticket or PR link\nfactory run FE-123 or factory review PR"]
  READ{"Ticket or PR readable?"}
  STOPREAD["Stop before any agent call\nunreadable intake"]
  ROUTER{"Router, rule-based\nflow, size, clarity, UI,\ncontract need, risk tier"}
  REFUSE["Refused with a one-line reason\nnot A, E, F, or H, or tier T2"]
  CONFIRM["Developer confirms the route"]
  TOF["Flow F\nskip plan, build, and PR\nsee the review-only section"]
  PLAN["Context pack and plan.md\nallowed paths, AC map"]
  GATE{"Plan approval\nDeveloper, every A, E, and H run\ntied to the plan.md content hash"}
  UNT["Stop with questions\nACs not testable, no build"]
  TESTS["Frozen AC tests or failing bug test\nwritten before the build\nFlow H skips this step"]
  REPRO["cannot_reproduce\nFlow E only, attempts recorded"]
  BUILD["Builder in a git worktree\nCursor CLI via adapter"]
  GATES{"Code gates\nlint, typecheck, tests, build"}
  VERIFY{"Verifiers\nscope, AC tests, consistency,\nnon-empty, mockup-vs-UI"}
  REVIEW{"Reviewer, different family recommended\ndiff against the plan and each AC"}
  PR["Draft PR and run report\nDeveloper merges"]
  HUMAN["needs_human, no PR opened\nfailed check recorded"]

  IN --> READ
  READ -->|no| STOPREAD
  READ -->|yes| ROUTER
  ROUTER -->|out of scope| REFUSE
  ROUTER -->|F| TOF
  ROUTER -->|"A, E, H"| CONFIRM
  CONFIRM --> PLAN
  PLAN --> GATE
  GATE -->|revise| PLAN
  GATE -->|ACs not testable| UNT
  GATE -->|approved| TESTS
  TESTS -->|"E: cannot reproduce"| REPRO
  TESTS -->|tests ready| BUILD
  BUILD --> GATES
  GATES -->|"fix, max 2"| BUILD
  GATES -->|still failing after 2| HUMAN
  GATES -->|green| VERIFY
  VERIFY -->|"fail, max 2"| BUILD
  VERIFY -->|still failing after 2| HUMAN
  VERIFY -->|all pass| REVIEW
  REVIEW -->|"revise, max 2"| BUILD
  REVIEW -->|still open blockers after 2| HUMAN
  REVIEW -->|approved| PR

  class IN start
  class READ,ROUTER,GATE,GATES,VERIFY,REVIEW decision
  class CONFIRM human
  class PLAN,TESTS core
  class BUILD,TOF agent
  class PR ok
  class STOPREAD,REFUSE,UNT,REPRO,HUMAN stop

  classDef start fill:#fafafa,stroke:#44403c,color:#1c1917,stroke-width:1.5px
  classDef human fill:#ffedd5,stroke:#c2410c,color:#9a3412,stroke-width:1.5px
  classDef core fill:#dbeafe,stroke:#1d4ed8,color:#1e3a8a,stroke-width:1.5px
  classDef agent fill:#ede9fe,stroke:#6d28d9,color:#5b21b6,stroke-width:1.5px
  classDef decision fill:#ccfbf1,stroke:#0f766e,color:#115e59,stroke-width:1.5px
  classDef ok fill:#dcfce7,stroke:#15803d,color:#14532d,stroke-width:1.5px
  classDef stop fill:#ffe4e6,stroke:#be123c,color:#9f1239,stroke-width:1.5px
```

Colors, when the renderer keeps them: orange is the Developer, blue is factory code, purple is an agent step, teal is a decision, green is a successful output, red is a stop.

A per-run dollar, turn, and wall-clock cap is enforced across the whole run. It is not a node on the diagram. When a cap is hit the run stops, keeps the worktree, and reports `exit_reason: budget` or `timeout`.

<a id="actors-and-components"></a>

## 2. Actors and components

| Piece | Role |
| --- | --- |
| Developer | Confirms the route, approves the plan, posts reviews, and merges. |
| CLI | The `factory` commands. Every client calls the same core entry point. The core has no client-specific path. |
| Router | Rules on labels, paths, and text. Classifies flow, size, clarity, UI involvement, contract need, and risk tier. |
| Planner | Writes one `plan.md` from a context pack. |
| Builder | Edits code in a git worktree through the CLI adapter. |
| Verifiers | Code checks: plan conformance, frozen AC tests, verdict consistency, non-empty checks, write scope, and mockup-vs-UI. |
| Reviewer | A different model family from the builder is recommended. Checks the diff against the plan and each acceptance criterion, with file and line evidence. |
| Inspect UI | Read-only page on localhost over the event log and run folders. |

Every agent call goes through `WorkerRuntime.run` (prompt, working directory, allowed paths, model, budget, session id, schema). The call returns a result, cost, tokens, events, and an exit reason. Each adapter wraps a CLI process. Inputs are flags and a prompt. Output is parsed from the CLI's JSON or text stream. Cost and tokens are taken from the CLI when it reports them, and estimated and flagged when it does not. A wall-clock timeout kills the process tree.

Cursor `agent` is the primary runtime. `opencode` and Copilot CLI are adapters on the same contract. Claude Code is an optional fallback adapter. The Cursor SDK and API are out of the MVP. Exact output fields per CLI are still to be verified.

Models are set per role in config, not in pipeline code. A different model family for the builder and the reviewer is recommended. One model for every role is valid. No role uses a "high fast" model variant.

<a id="entry-points"></a>

## 3. Entry points

A run starts from a manual command. There is no polling and no webhook.

| Command | What it starts |
| --- | --- |
| `factory run <ticket>` | One Jira key. Example: `factory run FE-123`. Flows A, E, and H. |
| `factory review <PR>` | One teammate pull request. Flow F. |
| `factory inspect` | The read-only localhost inspector. |

Jira is read with `acli` or REST, and that access is read-only. GitHub access is `gh`, used to open draft PRs and to fetch a PR for review.

Runs execute on the Developer's machine, in git worktrees. One run at a time, or two in parallel when their paths do not overlap.

An agent client calls the same entry point as the CLI. OpenCode is one such client, covered by a one-time smoke test. It is not a separate surface.

Commands that continue a run, or that exist only for developing the factory, are in [Plan and approval](#plan-and-approval), [Run folders and inspect](#run-folders-and-inspect), and [Measuring the factory](#measuring-the-factory).

<a id="routing"></a>

## 4. Routing

The router records the route and the rule that chose it. The Developer confirms the route by approving the plan. There is no separate confirmation step. See [Router](/reference/router) and [Flow diagrams](/reference/flows).

| Flow | MVP | What it is |
| --- | --- | --- |
| A | In | Small clear story, T0 or T1, with testable acceptance criteria |
| E | In | Bug or regression. A failing reproduction test comes before the fix |
| F | In | Review a teammate's PR. Read-only |
| H | Limited | T0 chores only: a patch or minor dev-dependency bump, or a lint autofix. Existing tests are the spec |
| C | In | Refinement via `factory refine`, for any readable ticket: a grilling round, optional FigCraft mockups, and an approval wait before `factory plan` |
| D | Later | API contract with a backend. Always T2 |
| G | Later | Spike or prototype |

| Tier | How the requirements use it |
| --- | --- |
| T0 | Lowest tier. Flow H runs only when the router classifies the chore as T0 |
| T1 | Together with T0, the small stories flow A can accept |
| T2 | Unknown tier, or work the MVP refuses. Unknown tier means T2 |

A refusal is one line. The router refuses tier T2, tickets with the `epic` label, and flows D and G. It accepts flow C for `factory refine`, and `factory plan` refuses to build such a ticket until it is approved. The size of a ticket is never a reason to refuse it. A major version bump, a runtime dependency, or a new package is T2 and is refused.

<a id="plan-and-approval"></a>

## 5. Plan and approval

Flows A, E, and H pause here. Flow F has no plan.

There is one plan per ticket: `~/.factory/runs/<repo>/<ticket>/plan.md`. The planner writes it from a context pack kept in that run's `context/` directory.

The plan holds the goal, allowed paths, deny list, steps, an acceptance-criteria-to-check map, open questions with answers, and assumptions. The plan is Markdown. Code reads a YAML front matter with four keys, allowed_paths, deny_paths, ac_checks and open_questions, and an optional fifth, parts. A flow E plan adds repro: the new test that must fail on the base commit, how to trigger the bug, and the expected failure. The ticket and the base commit stay in the context pack and the run row. See [Plan contract](/reference/plan-contract). For every step the command takes, see [How factory plan runs](/reference/cli#how-factory-plan-runs).

A large flow A ticket still has one plan and one approval. Its `parts` divide the work by function, in build order, each with its own paths and criteria. The planner never refuses a ticket because of its size. The flow A cap applies per part, and `factory plan` shows the most the whole run may use. `factory run` builds the parts [one after another](#build-and-verify).

`revise` and hand edits change that same file in place. No version history is kept. The client shows the diff once, in chat or in CLI output, and does not store it.

| Path | How approval happens |
| --- | --- |
| Agent client, primary | OpenCode or Cursor agent calls `plan`, shows the plan and the open questions, takes answers and line changes, calls `revise` for a few rounds, and calls `approve` only when the Developer explicitly says to |
| CLI, quick path | `factory plan <ticket>`, then `factory revise <ticket> --changes "..."` or a hand edit, then `factory approve <ticket>` |

`factory resume <ticket> --approve` is an alias of approve. `factory resume <ticket> --changes "..."` is an alias of revise.

`plan.approved` stores the content hash of the current `plan.md`, plus the approver, the client, and the time. Any later change to `plan.md` voids that approval. The build refuses when no `plan.approved` matches the current hash, and it asks for approval again.

```mermaid
flowchart TB
  START["Routed A, E, or H ticket"]
  PLANFN["plan writes plan.md\ngoal, paths, deny list, steps,\nAC-to-check map, questions"]
  SHOW["Client shows the plan and open questions\nOpenCode, Cursor agent, or the CLI\nfactory plan FE-123"]
  DEV{"Developer's next step"}
  REV["revise, same plan.md in place\nanswers and line changes\ndiff shown once, not stored"]
  APPR["approve, only on an explicit instruction\nplan.approved records the hash,\napprover, client, and time"]
  BUILD["Build may start"]
  EDIT{"plan.md changed after approval?"}
  VOID["Approval void\nbuild refuses, approve again"]
  NOHASH["No matching plan.approved\nbuild refuses"]

  START --> PLANFN --> SHOW --> DEV
  DEV -->|changes| REV --> SHOW
  DEV -->|approve| APPR --> EDIT
  EDIT -->|yes| VOID
  EDIT -->|"no, hash matches"| BUILD
  EDIT -->|"missing or stale hash"| NOHASH

  class START,PLANFN,REV core
  class SHOW start
  class DEV,EDIT decision
  class APPR,BUILD ok
  class VOID,NOHASH stop

  classDef start fill:#fafafa,stroke:#44403c,color:#1c1917,stroke-width:1.5px
  classDef core fill:#dbeafe,stroke:#1d4ed8,color:#1e3a8a,stroke-width:1.5px
  classDef decision fill:#ccfbf1,stroke:#0f766e,color:#115e59,stroke-width:1.5px
  classDef ok fill:#dcfce7,stroke:#15803d,color:#14532d,stroke-width:1.5px
  classDef stop fill:#ffe4e6,stroke:#be123c,color:#9f1239,stroke-width:1.5px
```

The last decision is the check the build performs: the stored hash must match the file on disk.

<a id="build-and-verify"></a>

## 6. Build and verify

After approval, tests are written before the builder starts. Flow H skips that step.

| Flow | Before the builder starts |
| --- | --- |
| A | Frozen acceptance-criteria tests exist. The builder cannot edit them |
| E | A failing test that reproduces the bug is confirmed on the base commit. If it cannot be reproduced within the cap, the run stops as `cannot_reproduce` and records the attempts. The reproduction file is not modified after that confirmation |
| H | No separate test-authoring step. Existing tests are the spec |

A plan with several parts goes through tests, build, gates, verifiers and review once per part, in plan order and in one worktree. Each part is one commit, made after its review approves, and it does not change later. The last part also answers for the whole plan: every criterion and the mockup are checked before it is committed. A part that fails stops the run, the commits of the parts before it stay in the worktree, and no pull request opens. The run ends with [one draft pull request per part](#_7-outputs). See [Run state](/reference/run-state#a-plan-with-several-parts-fac-329).

The builder works in one git worktree per run, from a pinned base commit, through the CLI adapter. The Developer's working copy is never modified. The worktree path and the base commit are in the run report.

Code gates are lint, typecheck, unit tests, build, and e2e. They are the repo's own commands, judged by exit code, and they run in the worktree in that order. Build and e2e run only when the config sets them. A failure goes back to the builder up to `caps.<flow>.fix_loops` times (2 by default), then the run stops needs_human. See [Code gates](/reference/gates).

Plan conformance and the acceptance-criterion check run after the gates, in verifying. They are code, not a model. A failure goes back to the builder up to `caps.<flow>.fix_loops` times (2 by default), then the run stops needs_human. See [Verifiers](/reference/verifiers).

The reviewer runs after the verifiers, in reviewing, on the reviewer model, and it cannot write files. An approve that still has a blocking finding or an unmet criterion is changes requested. Changes requested go back to the builder up to `caps.<flow>.fix_loops` times (2 by default), and the gates and verifiers run again in that phase. See [Review](/reference/review).

| Verifier | Rule stated in the requirements |
| --- | --- |
| Plan conformance | Allowed paths and the deny list |
| Frozen AC tests | Visible in the worktree; the builder cannot edit them |
| Verdict consistency | Named. No separate rule is stated |
| Non-empty | A check that looked at zero items fails |
| Write scope | Revert-aware. An edit to a protected path aborts the run as a breach: frozen tests, verifier code, CI, `.env`, and lockfiles unless they are allowed |
| Mockup-vs-UI | For a UI ticket with an approved mockup (for example exported from FigCraft, attached to the ticket, or linked from `plan.md`). The verifier renders the view in the worktree, takes a Playwright screenshot at the mockup's viewport, and compares the two. Evidence (both images, a diff overlay, differing regions with notes) is saved in `verify/`. A ticket with no approved mockup skips this check and the report says so |

Frozen acceptance tests are visible in the worktree and protected from the builder; the record is frozen-tests.json in the run folder. See [Write scope](/reference/write-scope).

The comparison is a pixel diff in a 4 by 4 grid: a region above 2% fails. A vision-capable model will judge the regions too, once a way to pass it an image is confirmed. See [Verifiers](/reference/verifiers).

A different model family for the reviewer is recommended. One model for every role is valid, including `grok-4.7`, for budget or testing. It checks the diff against the plan and each acceptance criterion, with file and line evidence. Code rejects an approval that leaves a blocking item or an unmet criterion.

Gate failures, verifier failures (including a mockup miss), and review findings each return to the builder up to `caps.<flow>.fix_loops` times (2 by default), counted separately. After that the run stops as `needs_human` and no PR is opened. The report says which check failed and why.

For a flow E fix, the new test passes, existing tests pass, and the reproduction file is unchanged since it was confirmed failing.

For a flow H change, the lockfile diff touches only the intended packages, and the full suite and build pass.

```mermaid
flowchart TB
  A1["Plan with allowed paths\nand an AC-to-check map"]
  A2["Frozen AC tests written\nbefore the builder starts"]
  A3{"Gates, verifiers,\nand the reviewer pass?"}
  A4["Draft PR and run report\nlinked to the ticket"]
  A5["No PR\nreport names the failed check"]
  A1 --> A2 --> A3
  A3 -->|yes| A4
  A3 -->|still failing after 2 loops| A5
  class A1,A2 core
  class A3 decision
  class A4 ok
  class A5 stop
  classDef core fill:#dbeafe,stroke:#1d4ed8,color:#1e3a8a,stroke-width:1.5px
  classDef decision fill:#ccfbf1,stroke:#0f766e,color:#115e59,stroke-width:1.5px
  classDef ok fill:#dcfce7,stroke:#15803d,color:#14532d,stroke-width:1.5px
  classDef stop fill:#ffe4e6,stroke:#be123c,color:#9f1239,stroke-width:1.5px
```

Flow A, inside the shared pipeline. The builder cannot edit the frozen tests.

```mermaid
flowchart TB
  E1["Failing test that reproduces the bug,\nconfirmed on the base commit\nbefore any fix"]
  E2{"Reproduced within the cap?"}
  E3["cannot_reproduce\nand the attempts made"]
  E4["Fix. The new test passes\nand existing tests pass"]
  E5["Draft PR: regression test,\nfix, and root cause\nin one paragraph"]
  E1 --> E2
  E2 -->|no| E3
  E2 -->|yes| E4 --> E5
  class E1,E4 core
  class E2 decision
  class E5 ok
  class E3 stop
  classDef core fill:#dbeafe,stroke:#1d4ed8,color:#1e3a8a,stroke-width:1.5px
  classDef decision fill:#ccfbf1,stroke:#0f766e,color:#115e59,stroke-width:1.5px
  classDef ok fill:#dcfce7,stroke:#15803d,color:#14532d,stroke-width:1.5px
  classDef stop fill:#ffe4e6,stroke:#be123c,color:#9f1239,stroke-width:1.5px
```

Flow E, the bug-specific steps. Gates, verifiers, and the reviewer still run as in the overview.

```mermaid
flowchart TB
  H1["T0 only: patch or minor\ndev-dependency bump,\nor lint autofix"]
  H2["No separate\ntest-authoring step"]
  H3["Lockfile diff touches only\nthe intended packages"]
  H4["Full suite and build pass,\nthen a draft PR"]
  H1 --> H2 --> H3 --> H4
  class H1,H2,H3 core
  class H4 ok
  classDef core fill:#dbeafe,stroke:#1d4ed8,color:#1e3a8a,stroke-width:1.5px
  classDef ok fill:#dcfce7,stroke:#15803d,color:#14532d,stroke-width:1.5px
```

Flow H, the chore-specific steps. Plan approval still happens. A major bump, a runtime dependency, or a new package is refused at routing as T2.

<a id="outputs"></a>

## 7. Outputs

A draft PR opens only when the gates, the verifiers, and the reviewer pass. `factory run` then commits in the worktree, pushes only `factory/<ticket>-<run-id>` (the whole run id) to the work repo's origin, opens one draft pull request, records `draft_pr`, and moves the run to `passed`. A failed commit, push, or open stops `needs_human` and records no `draft_pr`.

A plan with several parts opens one draft per part instead, so a large change can be reviewed in small steps. Each part has its own branch, `factory/<ticket>-<run-id>-part-<n>`. The first draft targets the base branch and each next one targets the branch of the part before it. Factory then links them as a GitHub stack. When the repository has no stacks, the drafts stay with those bases, and the output and `report.md` say that they are not linked. See [the stack](/reference/review#a-stack-with-one-draft-per-plan-part-fac-330).

| Output | What the Developer gets |
| --- | --- |
| Pull request | Draft, one per plan part. It links the ticket and includes the run report. The factory never merges, never approves, and never pushes to other branches |
| Merge | The Developer's. Every merge in the MVP is a human merge |
| Flow E | The PR contains the regression test, the fix, and the root cause in one paragraph |
| UI screenshots | The PR description shows the key images from `verify/` |
| Run report | Route, plan, acceptance criteria and their checks, gate results, fix loops, model per role, tokens, cost, duration, and human gates |

Code stays in the worktree and on the draft PR branch. It is not copied into the run folder.

If a required artifact is missing, the report marks it missing and the run cannot end as `passed`.

<a id="flow-f-review-only"></a>

## 8. Flow F (review only)

`factory review <PR>` takes a pull request URL linked to a Jira ticket. It skips the plan, the build, and PR creation. It reuses the reviewer and the acceptance-criteria checks.

```mermaid
flowchart TB
  IN["factory review PR\nPR URL linked to a Jira ticket"]
  FETCH["Fetch the PR and its Jira ticket\nread-only intake"]
  READ{"Readable?"}
  STOP["Stop before any agent call"]
  WT["Git worktree at the PR head"]
  GATES["Code gates on the PR head\nlint, typecheck, tests"]
  ACS["Check each AC\nmet or not met, with file and line evidence"]
  M1["First model lists findings"]
  M2["Second model filters findings\nunsupported ones are dropped\nor marked low confidence"]
  OUT["Draft review.md in the run folder\nDeveloper posts it"]

  IN --> FETCH --> READ
  READ -->|no| STOP
  READ -->|yes| WT --> GATES --> ACS --> M1 --> M2 --> OUT

  class IN start
  class FETCH,WT,GATES,ACS core
  class READ decision
  class M1,M2 agent
  class OUT ok
  class STOP stop

  classDef start fill:#fafafa,stroke:#44403c,color:#1c1917,stroke-width:1.5px
  classDef core fill:#dbeafe,stroke:#1d4ed8,color:#1e3a8a,stroke-width:1.5px
  classDef agent fill:#ede9fe,stroke:#6d28d9,color:#5b21b6,stroke-width:1.5px
  classDef decision fill:#ccfbf1,stroke:#0f766e,color:#115e59,stroke-width:1.5px
  classDef ok fill:#dcfce7,stroke:#15803d,color:#14532d,stroke-width:1.5px
  classDef stop fill:#ffe4e6,stroke:#be123c,color:#9f1239,stroke-width:1.5px
```

The draft lists each acceptance criterion as met or not met, with file and line evidence, and includes the lint, typecheck, and test results from the PR head. A second model drops findings it cannot support, or marks them low confidence.

The result is `review.md` in the run folder. Nothing is posted, approved, or pushed. The Developer posts the review. The front-door skill runs `factory review <PR>` from a chat and says the same.

<a id="stop-conditions"></a>

## 9. Stop conditions

| Condition | Result |
| --- | --- |
| Ticket or PR cannot be read | Stop before any agent call |
| Not flow A, E, F, or H, or tier T2 | Refused, with a one-line reason |
| Acceptance criteria are not testable | Stop with the questions to ask. No build |
| Flow E cannot reproduce the bug within the cap | Status `cannot_reproduce`, exit code 1, with the attempts made. Add more information to the ticket, then plan again |
| A gate, verifier, or review is still failing after 2 loops | Status `needs_human`. No PR. The report names the failed check and why |
| Edit to a protected path | Abort as a breach |
| Dollar, turn, or wall-clock cap | Stop, keep the worktree, `exit_reason: budget` or `timeout` |
| `plan.md` hash missing or stale | The build refuses and asks for approval again |

Recommended per-run caps, still open questions and still estimates: flow A $5 and 30 minutes per plan part, E $6 and 45 minutes, F $2 and 15 minutes, H $2 and 15 minutes.

<a id="run-folders-and-inspect"></a>

## 10. Run folders and inspect

The factory home is `~/.factory/`, outside every repo. Each work repo holds only committed config.

```text
~/.factory/
  factory.db                          # SQLite event log
  worktrees/<repo>/<ticket>/          # git worktree for the run
  runs/<repo>/<ticket>/
    ticket.json                       # Jira snapshot: title, description, ACs, labels, links
    plan.md                           # the one plan
    plan.approved                     # hash, approver, client, time
    context/                          # context pack the planner used
    decisions.md
    evidence/diff.patch
    evidence/gates/                   # command output
    verify/                           # Playwright screenshots
    report.md                         # run report
    review.md                         # review verdict; the flow F draft is later

<work-repo>/
  .factory/config.yaml                # protected paths, gate commands, flow caps
  AGENTS.md                           # project rules for every runtime
```

Project skills live in `SKILL.md`, readable by any runtime. Nothing from a run is committed. `git log` and `git status` in the work repo show no factory artifacts outside the draft PR branch and `.factory/config.yaml`.

Every event is a row in `factory.db` with run id, role, model, step, start, end, cost, tokens in, tokens out, and status. Gate events include the evidence: what was checked, the inputs, and the result. An event missing a required field fails that run's schema check.

`factory clean` removes a worktree when every pull request of the run merged, the run was abandoned, or a `breach` or `refused` run has `ended_at`. There is no age wait. Run folders and the event rows are kept. It takes no `--older-than` flag, and nothing runs it on a schedule: it applies that cleanup when you run it.

`factory inspect` serves the UI from the factory install on `127.0.0.1`, answers GET and HEAD only, prints the URL it bound, and does not change a run, a file, a PR or Jira.

```mermaid
flowchart TB
  I1["factory inspect\nreads the event log and run folders"]
  I2["Run list: repo, tier, start, lane states,\nstatus line, cost, duration, tokens,\nfix loops, draft PR, polls"]
  I3["Run detail: header totals and\none timeline lane per role"]
  I4["Step detail, gate evidence,\nfilterable event log"]
  I1 --> I2 --> I3 --> I4
  class I1,I2,I3,I4 core
  classDef core fill:#dbeafe,stroke:#1d4ed8,color:#1e3a8a,stroke-width:1.5px
```

| View | What it shows |
| --- | --- |
| Run list | Cards served at `/runs?flow=&status=`. Each card links to `/runs/<run_id>`. Several runs of one ticket are separate links. Repo, tier, flow, request summary, start, six lane states, status line, cost, duration, tokens, fix loops, and the draft PR number. The list polls. Newest first. Filter by flow and status. Search stays out of the URL |
| Run detail | `/runs/<run_id>`. That run opens. An unknown id shows `run not found`. Header totals (cost, wall-clock duration with the approval-wait sub-line, tokens in and out, fix loops, step count) equal the Σ row. The table is the `steps` rows, with the stored step id (attempt 2 and later as `<step> · attempt <n>`), cost label, token pair and `context_used / context_window`. A non-`ok` exit reason is shown in plain words next to the status. The timeline has six lanes. Planner, builder and reviewer draw one bar per step, labelled the same way. Router, gates and verifiers draw a bar when `ended_at` is present, and a point marker when it is null. `draft_pr` stays the marker `open_pr → PR #<number>`. The approval wait is a band and the axis says `axis compressed`. The live now line is still later. |
| Step | Prompt or request, plan, outputs (diff summary, files, review findings), cost, time, and tokens |
| Gate evidence | Result, and what it looked at: command and exit code, files and paths, the AC-to-test map, item counts. Zero check rows, or a verifier payload status inspected_nothing, is the inspected-nothing state. A check row with ok 0 is a failed check. The two states are different |
| Event log | On `/runs/<run_id>/events`, newest first. Filter by role, step and type. Detail is one line from the payload (`from → to`, `flow · tier · rule: …`, the gate command, `PR #<n>`, `plan.md added`, `approvable`). A `usage` row stays `–`. A long plan hash keeps its first 8 and last 4 characters. An approvals row comes from the approvals table and is not an event of type approval. A bad payload stays as a named gap. |
| Bad events | Missing or malformed fields are named (`events.<id>.payload`, `events.<id>.step`, `steps.<step>.ended_at`). A missing prompt is `missing`. A `passed` run with no outcomes row is `outcome missing` when `ended_at` is 7 days or more before that clock. A run row with no run folder is `runs/<repo>/<ticket>`. The rows that exist are still shown and the page stays up |

An open run (stored status is a phase) refetches `GET /api/runs/<id>` on the timeline, events and gates tabs, and `GET /api/runs/<id>/events?since=` on the timeline and events tabs, every `poll_interval_ms` from `GET /api/server` (1 s before that body arrives). `since` is the newest id the page has. The events response stays ascending. The event log sits on `/runs/<run_id>/events` and shows newest first. The timeline page does not show it. Polling stops when the status is no longer a phase, including `passed` and `killed`. The live process line is the process row with no `ended_at`. The run page does not poll `GET /api/list`. Stopping stays `factory kill`. SSE, a context-window percentage, side-by-side comparison, and approve or stop buttons stay later (ADR-010). In dev mode the inspector can also show baseline reports, read-only. See the next section.

<a id="measuring-the-factory"></a>

## 11. Measuring the factory

`factory baseline` and `factory compare` are dev-only. They are not user-facing commands. They are never installed into a work repo and never run on one. They complement an eval set of past pull requests. They do not replace it.

The sample is a fixed to-do app in its own repo: TypeScript, React, Vitest, Testing Library, and Playwright for a few end-to-end checks. Each version is an immutable git tag (`todo-v0`, `todo-v1`, …) with a start state, one story for the new feature, hidden acceptance tests kept outside the agent worktree, and a written expected outcome. Tags are never moved. Changing the hidden tests means a new tag. The ladder order is a suggestion.

| Version | Adds | What it stresses | MVP |
| --- | --- | --- | --- |
| v0 | Add, complete, delete, list, with unit tests | The pipeline runs end to end | In |
| v1 | Filters with URL state (all, active, done survive reload and the back button) | State kept in sync in two places | In |
| v2 | Optimistic updates with rollback on a mocked API failure | Async state and error paths | In |
| v3–v6 | Drag-and-drop, offline queue, i18n, accessibility focus | Later. Harder features wait until v2 passes | Later |

`factory baseline todo-v1` runs four tasks through the same entry point as a normal run: a feature (flow A), a bug with a known reproduction (E), a seeded PR with planted defects (F), and a chore (H). It pins and records the base commit, sample version, factory version, runtime, model ids, and a hash of the prompts and skills. An unpinned input fails before any agent call.

The decided baseline runtime is the Cursor `agent` CLI with the configured builder and reviewer models. Other CLIs are separate, labeled reports.

A sample version passes for a factory version only when every task meets its expected outcome in all k repeats (pass^k, default k = 3, an estimate): hidden tests pass, gates are green, the review catches every planted defect with no false approve, and the per-task cost cap holds. One failed repeat marks the version not passed, and names the task, the criterion, and the repeat.

Reports are written to `baseline-reports/<sample-version>/<factory-version>/report.json` and `report.md` in the factory source repo, with a `schema_version` field. They are never written to `~/.factory/` or to a work repo.

`factory compare <reportA> <reportB>` prints per-metric deltas. A task or criterion that went from pass to fail is flagged when it repeats often enough to count: a pass-to-fail in at least 2 of 3 repeats (the default, an estimate), or a metric past tolerance. Smaller deltas are labeled noise. Reports with different `schema_version` values are refused.

Recommended noise tolerances, still open questions and still estimates: cost or tokens more than 15% worse, duration more than 20% worse, hidden-test pass rate down by more than 2 points.

For each flagged regression, compare links the run ids, the failing step, the transcript path, and the gate evidence from both reports. Each link opens an existing file.

`factory baseline todo-v2 --confirm` runs hidden held-out tasks and lists tuning-set and held-out pass rates in separate fields. A normal tuning run never reads or runs the held-out tasks.

From `todo-v2` on, one UI task has an approved mockup and a planted visual difference. The mockup-vs-UI verifier must catch it, and the catch counts as a canary.

The grader, hidden tests, held-out tasks, planted defect lists, mockup differences, and canaries stay outside the agent worktree and are never passed to an agent.

Separately, every factory change replays an eval set of past tickets and runs gate canaries. A change is accepted only if the eval pass rate does not drop and every canary is caught.

```mermaid
flowchart TB
  D1["factory baseline todo-vN\npins commits, models, and the prompt hash"]
  D2["Four tasks through A, E, F, and H\nk repeats"]
  D3["report.json and report.md\nin the factory source repo"]
  D4{"factory compare"}
  D5["Regression: a repeated fail,\nor a metric past tolerance"]
  D6["Smaller deltas labeled noise"]
  D7["factory baseline --confirm\nheld-out tasks, shown separately"]
  D1 --> D2 --> D3
  D3 --> D4
  D3 --> D7
  D4 --> D5
  D4 --> D6
  class D1,D2,D3,D7 core
  class D4 decision
  class D5 stop
  class D6 ok
  classDef core fill:#dbeafe,stroke:#1d4ed8,color:#1e3a8a,stroke-width:1.5px
  classDef decision fill:#ccfbf1,stroke:#0f766e,color:#115e59,stroke-width:1.5px
  classDef ok fill:#dcfce7,stroke:#15803d,color:#14532d,stroke-width:1.5px
  classDef stop fill:#ffe4e6,stroke:#be123c,color:#9f1239,stroke-width:1.5px
```

<a id="glossary"></a>

## 12. Glossary

| Letter | MVP | Meaning |
| --- | --- | --- |
| A | In | Small clear story, T0 or T1, with testable acceptance criteria |
| E | In | Bug or regression. Failing reproduction test before the fix |
| F | In | Review a teammate's PR. Read-only. Local `review.md` |
| H | Limited | T0 chore: patch or minor dev-dependency bump, or lint autofix |
| C | In | Refinement, grilling, FigCraft mockups, approval wait |
| D | Later | API contract with a backend. Always T2 |
| G | Later | Spike or prototype |

| Tier | Meaning |
| --- | --- |
| T0 | Lowest tier. Flow H runs only when the chore is classified T0 |
| T1 | With T0, a small clear story that flow A can accept |
| T2 | Unknown tier, or out of the MVP. Refused with a one-line reason |

| Term | Meaning |
| --- | --- |
| Developer | The person who confirms the route, approves the plan, posts the review, and merges |
| AC | An acceptance criterion on the Jira ticket |
| Context pack | The material the planner used, stored under `context/` |
| `plan.md` | The one plan for a ticket. Revisions edit it in place |
| `plan.approved` | The content hash of that plan, with approver, client, and time. An edit voids it |
| Worktree | One git checkout per run, from a pinned base commit. The working copy stays untouched |
| CLI adapter | A `WorkerRuntime.run` wrapper around `agent`, `opencode`, or Copilot CLI |
| Code gate | Lint, typecheck, unit tests, or build, judged by exit code |
| Verifier | A code check after the gates. See [Build and verify](#build-and-verify) |
| Reviewer | Checks the diff. A different model family from the builder is recommended |
| Fix loop | One return to the builder after a failed gate, verifier, or review. The cap is `caps.<flow>.fix_loops`, 2 by default, for each of the three |
| `needs_human` | Stop after the loop cap. No draft PR |
| `cannot_reproduce` | Flow E stop when the bug is not reproduced within the cap |
| `exit_reason` | `budget` or `timeout` when a per-run cap is hit. The worktree is kept |
| Draft PR | A pull request the factory opens and the Developer merges |
| Run report | `report.md`: route, plan, checks, cost, and time |
| `review.md` | The review verdict for this phase. The flow F draft is later. |
| Factory home | `~/.factory/`, outside every work repo. Holds the database, worktrees, and runs |
| Baseline | A dev-only run of a tagged to-do sample. Never on a work repo |
| pass^k | Every one of k repeats must pass. Default k is 3, an estimate |
| Canary | A known-bad fixture that its gate must catch |
| Held-out task | A hidden task used only to confirm a factory change, never while tuning |
