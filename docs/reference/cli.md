---
title: The factory command
description: Commands, the --json envelope, exit codes and error codes of the factory CLI.
---

# The factory command

`factory` is the command line entry point. After `npm run build`, `npm link` (run once, by hand) puts it on your `PATH`. Without linking, run `node dist/src/cli/main.js`. While changing the CLI, run `npm run build:watch` so `dist/` stays up to date without rebuilding by hand.

```sh
factory <command> [arguments] [--json]
```

## Commands

| Command | What it does | Checks git |
| --- | --- | --- |
| `version` | Prints `factory <version>` from `package.json`. `factory --version` is the same command. | no |
| `clean` | Removes eligible worktrees after a merge, an abandon, or the end of a breach or refused run, unless a newer run still needs that shared path, a recorded path inside it still has `.git`, or the run is in a phase; leaves run folders; prints disk use per area. See [factory clean](/reference/clean). | no |
| `init` | Writes a starter `config.yaml` and a starter repo config for the current checkout, never over an existing file. See [factory init](#factory-init). | yes |
| `abandon <ticket>` | Ends the open run of a ticket, keeps its worktree and frees its slot. See [factory abandon](#factory-abandon-ticket). | yes |
| `kill <ticket>` | Stops the run of a ticket in the current checkout and keeps its worktree. See [factory kill](/reference/kill). | yes |
| `plan <ticket>` | Classifies the ticket, then for flow A or E at T0 or T1 runs preflight, reads the ticket into a snapshot, makes a new worktree folder named after the run id and runs the plan step, and stops at `awaiting_approval`. Flow F is refused and the next action names `factory review <PR>`. `--replace` first abandons an open run of that ticket, then plans. `--evidence <file>` attaches what was seen on a deployed app (flow E). `--mockup <file>` attaches the approved mockup PNG. Installs nothing and builds nothing. See [factory plan](#factory-plan-ticket). | yes |
| `refine <ticket>` | Questions any readable ticket once against the repo (flow C) and writes `decisions.md`, `refined-acs.md` and `questions.md` to the run folder, and for a UI ticket a FigCraft mockup with PNG exports (`--ref <file>` adds reference images). Writes nothing to the ticket. See [factory refine](#factory-refine-ticket). | yes |
| `run <ticket>` | Plans a ticket that has no run. On an `awaiting_approval` run it checks the approval, re-reads the ticket, runs preflight, installs once and runs one builder step, then stops `needs_human`. A `passed` run is refused with its draft PR number. Takes `--evidence <file>` and `--mockup <file>` too. See [factory run](#factory-run-ticket). | yes |
| `review <url>` | Reads a GitHub pull request and its ticket runs the gates on the PR head and checks the ticket's criteria with the reviewer and filters its findings with a second model, then drafts `review.md` and copies it to the clipboard (flow F). It writes nothing to any host. See [factory review](#factory-review-url). | yes |
| `approve <ticket>` | Records an approval of the current `plan.md` of a run that is `awaiting_approval`, bound to the plan hash. Takes `--client <name>` (default `cli`). Does not build. See [Approval integrity](/reference/run-folder#approval-integrity). | yes |
| `revise <ticket>` | Takes `--changes "<text>"`. Reruns the planner on the current `plan.md`, prints what changed and voids the approval. Does not build. At most 2 revisions per run. See [Approval integrity](/reference/run-folder#approval-integrity). | yes |
| `resume <ticket>` | Continues a stopped run of a ticket from its checkpoint, in its existing worktree. Takes `--from <step>`, `--skip-explorer`, `--cap +$N`, and `--minutes +N`; `--approve` and `--changes` are aliases of `approve` and `revise`, and answer the [mockup pause](/reference/resume#mockup-pause-flow-c) of a flow C run. See [factory resume](/reference/resume). | yes |
| `status [ticket]` | Lists the active and the 10 most recent runs, or only the runs of one ticket, without writing anything. See [factory status](/reference/status). | no |
| `inspect` | Serves a read-only page on 127.0.0.1. See [factory inspect](/reference/inspect). | no |
| `outcome <ticket> <outcome>` | Records an outcomes row for the latest ended run of the ticket in this checkout. See [factory outcome](#factory-outcome). | yes |
| `dev-init [path]` | Dev only. With a path, creates a throwaway factory home (marker and starter `config.yaml`). With `--sample <tag>`, unpacks the checked-in to-do sample under an existing throwaway home and writes a path-matched repo config; `todo-v1` and `todo-v2` also write private grading files next to the home. Path and `--sample` together are refused. Installs nothing. See [Sandbox and dev-init](/reference/sandbox). | no |
| `dev-approve <ticket>` | Dev only. Records an approval of the current `plan.md` for a sandbox run in a throwaway factory home. `FACTORY_LIVE=1` also allows a real worker. Any other value still refuses a non-fake worker. Dev only: `factory approve` is the product command. `dev-approve` stays the throwaway sandbox command (approver `agent-debug`, client `dev-harness`) and records through `PlanApproval.record`. See [Agent runbook](/agent-runbook). | no |
| `help` | Lists the commands. | no |

`help`, `version`, `status`, `inspect`, `clean`, `dev-init` and `dev-approve` answer at once: they skip the git check. Every other command checks git once before it runs. All commands check Node first.

The [agent runbook](/agent-runbook) lists the surfaces an agent may use in M1, the failure-detection loop and the stop limits. It stays on the throwaway factory home and the sandbox.

`factory` with no command prints the usage text and exits 2.

A command accepts only its own flags, its declared positional arguments and the global `--json`. An unknown flag or a stray argument is refused with exit 2.

### Front-door skill for agent clients

`skills/factory/SKILL.md` teaches an agent client (OpenCode or Cursor agent) to turn a sentence such as "work on FE-123" or "review" followed by a pull request URL into the matching `factory` command and to pass on what the command prints. The phrase-to-command table lives in that file. The skill never plans, builds or approves by itself, and it never states an approval that `factory approve` did not record; the CLI is the only implementation.

Install it with `npm run skill:install`. With no argument it writes `<home>/.agents/skills/factory/SKILL.md`; `npm run skill:install -- <absolute folder>` uses another skills folder. It writes that one file, changes nothing in a work repo, and a second run prints `Already up to date`. OpenCode and Cursor both list `<home>/.agents/skills` as a global skills folder in their own docs (read on 2 Dec 2026). Loading it in each client is not yet tested live.

Tests check every command and `--json` field the skill names against the real CLI, check that the install writes one file, and run a small story, a bug and a review once the CLI way and once the client way to compare the run records. The skill also says that the factory never posts a review, and what to do after `cannot_reproduce`.

Manual smoke check (not part of `npm test`; it starts a client and spends model money, so it needs the owner's approval each time): in two throwaway factory homes, plan the sample ticket once with `factory plan FE-123 --json` and once through the client with the skill installed, then compare the route, flow and event types in `factory status FE-123 --json`. Two homes are needed because a ticket may have only one active run. How to start the client non-interactively is still open for OpenCode 2.x (`run --command` was removed). The script for this check and the repeated live chat check are a separate ticket.

### Positional arguments

A command declares its positionals by name, for example `kill` declares `ticket`. The router requires exactly one value per name. A missing value or an extra one is refused as `invalid_usage` (exit 2) with a message that names the argument, for example `factory kill needs a ticket.` A command that declares no positionals accepts none. A command can also declare optional positionals, for example `status` declares `[ticket]`: zero or one value is accepted, and a further one is refused as `invalid_usage`. `help` shows them in square brackets.

Commands run from the folder given to `runCli` as `cwd`, which defaults to the process folder. Tests pass a temp folder instead of changing directory.

### `factory init`

```sh
cd path/to/example-frontend
factory init
```

`init` writes `<home>/config.yaml` and `<home>/repos/<checkout-folder>.yaml` as described in [Starter config](/reference/factory-config#starter-config). It takes no flags and no arguments; there is no `--force`. Outside a git checkout it can still write the global file. A checkout folder that is not a slug is `repo_name_invalid` (exit 2) before any file is written. The message names `<folder>.yaml` and a rename such as `my-app.yaml`.

Exit 0 when at least one file was written; `next_command` is null. Exit 2 `init_present` when nothing was written, for example both files already exist. A printed section to paste in is part of the message. A file that does not load stops the command with its own error before anything is written. With `--json`, `data` is `{ "written": [...], "skipped": [...], "models_section": string or null, "risk_tiers_section": string or null }`.

### `factory kill <ticket>`

```sh
cd path/to/example-frontend
factory kill FE-123
```

`kill` finds the repo from the current folder: the git top folder of `cwd`, the repo config that matches it, and the config file name without `.yaml` (for example `repos/example-frontend.yaml` gives `example-frontend`). A repo config whose name is not a slug is refused as `repo_name_invalid` before the event log is opened. It then takes the one run of that repo and ticket that is not `passed`, `approved`, `refused`, `breach` or `abandoned`. A run that is already `killed` counts.

It moves the run to `killed`, stops the recorded process trees (children first, a polite stop before SIGKILL), writes a `killed` event and keeps the worktree. On success the text names the ticket, that the worktree was kept, and the run folder path. `next_command` is `factory resume FE-123` when the run had reached building. A kill in `preflight`, `routing`, `planning` or `awaiting_approval`, or of a flow C run, names `factory abandon FE-123`. Details: [factory kill](/reference/kill); to continue a build-phase run, see [`factory resume`](#factory-resume-ticket).

A `needs_human` run that waits for a login keeps its status: only its dev server and login window are stopped, and `next_command` is `factory resume FE-123`. See [a run that waits for a login](/reference/kill#a-run-that-waits-for-a-login).

A second `factory kill FE-123` on a run that is already `killed`, with no live matching process, exits 0, signals nothing and keeps the worktree.

### `factory abandon <ticket>`

```sh
cd path/to/example-frontend
factory abandon FE-123
factory abandon FE-123 --reason scope --note "wrong ticket"
```

`abandon` finds the repo the same way `kill` does. A repo config whose name is not a slug is refused as `repo_name_invalid` before the event log is opened. It then takes the one run of that repo and ticket that is not `passed`, `approved`, `refused`, `breach` or `abandoned`. That includes a stop that is not a phase, such as `timeout`, `killed`, `needs_human`, `budget`, `cost_missing`, `interrupted`, `config_drift` or `cannot_reproduce`.

It moves the run to `abandoned` through `transition`, stops the recorded process trees the same way `kill` does, writes one `abandoned` event and one outcomes row, and keeps the worktree. `--reason` is `style`, `tests`, `behaviour`, `scope`, `incomplete` or `superseded`. Omitted, it is `superseded`. `--note` is optional and redacted. `report.md` is not rewritten. On success `next_command` is `factory run <ticket>`, and the text names the ticket, the previous status, that the worktree was kept, and the run folder.

A second `factory abandon` of that ticket, or a ticket with no open run, exits 2 as `run_not_found` and writes nothing. An unknown `--reason` is `reason_invalid` (exit 2) before anything is signalled or written.

### `factory plan <ticket>`

```sh
cd path/to/example-frontend
factory plan FE-123
factory plan FE-123 --replace
factory plan FE-123 --evidence response.json
factory plan FE-123 --mockup mockup.png
```

`plan` finds the repo from the current folder the same way `kill` does. A repo config whose name is not a slug is refused as `repo_name_invalid` before the ticket is read and before a run row is written. It then reads the ticket. It then classifies the ticket, records the flow and tier on the run, and continues only for flow A or E at T0 or T1, or flow H at T0: flow F is refused toward `factory review <PR>`, a [risky chore](/reference/router#flow-h-chores-fac-242) is refused, a bug that needs a deployed app or another repository stops ([Router](/reference/router#deployed-only-bugs-fac-126)), a ticket that [needs refinement first](/reference/router#flow-c-refinement-fac-254) is refused, and empty acceptance criteria on a chore stop with three questions, before preflight, a run folder or a worktree exists. See [Router](/reference/router). For an accepted ticket it runs the preflight checks and writes the run folder `ticket.json` (the ticket and a sha256 of its summary, description, acceptance criteria and status), writes `context/pack.json`, moves the run to `routing`, makes a new worktree folder at `<worktrees root>/<repo>/<ticket>/<run-id>` and runs the planner. A failure while creating that worktree ends the run as `refused` and the error is the one from the worktree, so the ticket's slot is free for the next `factory plan`. An ended run's folder is left in place. The planner may change worktree `plan.md` and nothing else. The command validates `plan.md`, sends one invalid plan back once, copies a valid plan into the run folder and removes the worktree file. The plan step runs under that flow's caps (flow A is 5 dollars and 30 minutes; flow E uses the E caps). It runs no install and no build step. See [Plan contract](/reference/plan-contract).

`--replace` first ends any open run of that ticket the same way `factory abandon` does: default reason `superseded`, worktree kept, slot freed. A ticket with no open run still plans. Without `--replace`, a second `factory plan` while a run is open is still `run_already_active`, and a worktree destination that already exists is still `worktree_invalid`.

`--mockup <file>` attaches the approved mockup of a UI ticket: one PNG of at most 10 MiB, taken from disk, never from a Jira attachment. A missing or unreadable file, a file that is not a whole PNG or a larger file exits 2 before the ticket is read and before `--replace` abandons anything. The file is copied unchanged to `context/mockup.png`, and `ticket.json` records its sha256, its pixel size and the name of the `ui.viewports` entry with that size, when one has it. `factory run` refuses another mockup, or a changed one, as `ticket_changed`. After verifying, `report.md` says `mockup-vs-UI: pass` or `fail` with `vision: not run`, and for a run without a mockup `mockup-vs-UI: skipped, no approved mockup`.

For a run with a mockup, every verifier round first takes a screenshot of the worktree's UI ([FAC-247](/reference/ports#ui-browser)). Factory runs `ui.dev_server` through `sh -c` in `gates_cwd` with `PORT` set to `ui.port`, waits up to 60 seconds for `ui.url` to answer, and writes `verify/ui-<step>.png` in the run folder at the mockup's pixel size. It then stops the server. The server has a process row while it runs, so `factory kill` stops it too. While another factory run uses the port, the check waits ([the port lock](/reference/ports#ui-browser)). A port that something else holds is not replaced with another one. A missing `ui` config, a taken port, a server that exits or does not answer, and a failed screenshot each exit 1 as `verify_failed` and leave the run `needs_human`; the builder is not asked to fix them. The screenshot is then compared with the mockup. A region that differs goes back to the builder like any failed verifier. See [Verifiers](/reference/verifiers#the-verifiers).

`--evidence <file>` attaches one file to a bug: `.har`, `.json` (one response), `.log` or `.txt` (a console log), or `.yaml` (flag values), at most 1 MiB. A missing file, another type or a larger file exits 2 before the ticket is read and before `--replace` abandons anything. A ticket that is not flow E is refused as `evidence_not_bug`; `--replace` has then already abandoned the open run. The file is copied to `evidence/input/` with secrets redacted, and the planner and `write_repro` prompts name that copy and quote its first 4000 characters. `repro.approach` must name the file. A bug with evidence passes the [deployed-only rule](/reference/router#deployed-only-bugs-fac-126), and `package.json` and the lockfiles become protected for that run, so a new package ends it as `breach`.

```mermaid
flowchart LR
  F["--evidence file"] --> R["readEvidenceInput: type, 1 MiB, sha256"]
  R --> T["route(ticket, tiers, true)"]
  T --> I["intakeTicket"]
  I --> C["evidence/input/ copy, redacted"]
  I --> S["ticket.json: both sha256"]
  C --> P["planner and write_repro prompts"]
  S --> V["factory run: evidenceChanged"]
  V -->|"differs"| X["ticket_changed, exit 2"]
```

The file is read once, before anything else. Prompts see only the redacted copy, and `factory run` checks both digests before it builds.

Redaction is the shared one: values of secret-named environment variables, well-known token prefixes and PEM keys. It does not know session cookies, bearer tokens of another shape or passwords in a HAR file. Remove those before you attach it. The prompts forbid calls to a deployed URL; nothing blocks the network of the repo's own test command.

On success the run is `awaiting_approval` and `next_command` is `factory approve FE-123`. A plan with a blocking question also ends `awaiting_approval` and exits 0, but `data.approvable` is `false`, `data.open_questions` lists the blocking questions and there is no `next_command`. `data.parts`, `data.max_cost_usd` and `data.max_minutes` are the number of [parts](/reference/plan-contract#parts-of-a-plan-fac-328) and the most the whole run may use. With more than one part the message says it too: `The plan has 3 parts. The whole run may use at most $15.00 and 90 minutes ($5.00 and 30 minutes for each part).` A second validation failure exits 1 as `plan_invalid`. A stop in `breach` exits 3 as `plan_breach`. A budget stop is still `plan_stopped`, with run status `budget`. The ticket is read with `acli` before the run starts, and the read is read-only. The event log is opened, and created if missing, before HEAD and before the fetch. A failed read is refused and leaves no run, no run folder and no worktree, and leaves that file at mode 0600 with no run row. `acli` missing, not signed in, not found and unreadable are the codes `ticket_source_missing`, `ticket_source_unauthenticated`, `ticket_not_found` and `ticket_unreadable`. Factory never runs `acli jira auth login`; sign in yourself. An opt-in live read exists, see [npm scripts](/reference/scripts#ticket-live); it runs only with Piotr's approval.

A ticket with an `approved` flow C run is planned from that run's decisions, refined criteria and mockup PNGs. An unapproved flow C run exits 2 as `refinement_not_approved`, a ticket changed since then as `ticket_changed`, and a missing approved file as `refinement_incomplete`. See [Planning from an approved run](/reference/router#planning-from-an-approved-run-fac-259).

#### How factory plan runs

Every step the command takes, with the exit code where it ends. Red boxes end the command.

```mermaid
flowchart TB
  S(["factory plan TICKET"]) --> A["Check platform, command, Node and git, then flags and arguments"]
  A --> B{"Ticket key is a Jira key?"}
  B -->|"yes"| C["Find the checkout, name the repo, load the config"]
  C --> Rp{"--replace?"}
  Rp -->|"yes"| Ab["Abandon the open run if one exists; keep its worktree"]
  Rp -->|"no"| Db["Open the event log, creating it if missing"]
  Ab --> Db
  Db --> D{"Planner model set?"}
  D -->|"yes"| E["Read HEAD with git rev-parse"]
  E --> F["Read the ticket with acli, read only"]
  F --> G["Route the ticket, pure"]
  G --> H["Start the run and write the route event"]
  H --> I{"Route decision"}
  I -->|"stop"| J["Move to routing, set refused or needs_human, write run_stop"]
  J --> K["Exit 2 route_refused, or exit 1 route_questions or route_deployed_only. No preflight, run folder, context pack, worktree or worker"]
  I -->|"flow A or E at T0 or T1"| L{"Preflight passes?"}
  L -->|"yes"| P["Move to routing"]
  P --> N["Create the run folder and write ticket.json"]
  N --> O["Write context/pack.json"]
  O --> Q["Create the worktree"]
  N & O & Q -->|"fails"| Fs["Run refused, write run_stop, show the original error. No worker"]
  Q --> R["Planner step, write scope on, that flow's caps, usage recorded"]
  R -->|"breach"| Sb["Exit 3 plan_breach"]
  R -->|"budget, timeout, killed, cost_missing or other stop"| Sx["Exit 1 plan_stopped. The run status is the stop reason"]
  R -->|"clean"| T{"Worktree plan.md exists?"}
  T -->|"no"| Sn["Run needs_human. Exit 1 plan_stopped. No retry"]
  T -->|"yes"| U{"plan.md valid?"}
  U -->|"invalid, first time"| V["Send it back once: second planner step, same caps"]
  V -->|"clean"| T
  V -->|"breach"| Sb
  V -->|"other stop"| Sx
  U -->|"invalid, second time"| Y["Run needs_human. Exit 1 plan_invalid. The bad plan stays in the worktree"]
  U -->|"valid"| Z["Copy plan.md into the run folder, remove the worktree file, move to awaiting_approval"]
  Z --> W{"Blocking question?"}
  W -->|"no"| Ok1["Exit 0, approvable true, next_command factory approve TICKET"]
  W -->|"yes"| Ok2["Exit 0, approvable false, questions printed, no next_command"]
  R0["Exit 2, no run, no run folder, no worktree"]
  A -->|"no_command, unknown_command, unknown_flag, invalid_usage, node_too_old, git_missing, git_too_old"| R0
  B -->|"no, ticket_invalid"| R0
  C -->|"checkout_invalid or a config error, next is factory init"| R0
  C -->|"repo_name_invalid: the repo config name is not a slug"| R0
  D -->|"no, model_missing"| R0
  E -->|"fails, checkout_invalid"| R0
  F -->|"ticket_source_missing, ticket_source_unauthenticated, ticket_not_found, ticket_unreadable"| R0
  L -->|"toolchain fails: node_too_old, git_missing or git_too_old. Run is refused"| M["Exit 2. No run folder, context pack, worktree or worker"]
  L -->|"models fail: for example missing_role, fast_model or model_not_accepted_by_cli. Run is refused"| M
  L -->|"protected_folder, when a role uses OpenCode. Run is refused"| M
  L -->|"config_drift. Run is config_drift"| M

  classDef start fill:#fafafa,stroke:#44403c,color:#1c1917,stroke-width:1.5px
  classDef core fill:#dbeafe,stroke:#1d4ed8,color:#1e3a8a,stroke-width:1.5px
  classDef agent fill:#ede9fe,stroke:#6d28d9,color:#5b21b6,stroke-width:1.5px
  classDef decision fill:#ccfbf1,stroke:#0f766e,color:#115e59,stroke-width:1.5px
  classDef ok fill:#dcfce7,stroke:#15803d,color:#14532d,stroke-width:1.5px
  classDef stop fill:#ffe4e6,stroke:#be123c,color:#9f1239,stroke-width:1.5px
  class S start
  class A,C,Db,E,F,G,H,J,N,O,P,Q,Z core
  class R,V agent
  class B,D,I,L,T,U,W decision
  class Ok1,Ok2 ok
  class R0,K,M,Fs,Sb,Sx,Sn,Y stop
```

Blue is factory code, violet is the planner, teal is a decision, green is success and red is a stop.

### `factory run <ticket>`

```sh
cd path/to/example-frontend
factory run FE-123
```

`run` is the one entry for a ticket. `factory plan` stays a thin wrapper over the same plan path, so a planning run of `plan` and of `run` leave the same rows, events and `plan.md` apart from ids and times. `run` looks at the latest run of the repo and ticket:

| Latest run | What `run` does |
| --- | --- |
| none, `refused`, `breach` or `abandoned` | Plans, as `factory plan` does, and stops at `awaiting_approval` with `next_command` `factory approve <ticket>`. |
| `awaiting_approval` | Checks the approval, re-reads the ticket, runs preflight, then builds once (below). Flow E first proves the bug in `reproducing` ([Run state](/reference/run-state#reproducing-flow-e)) and then builds. Time spent in `awaiting_approval` does not count toward the flow minutes cap. |
| `passed` | Refuses as `run_passed` (exit 2) and names the number of each draft pull request, and its url when the `draft_pr` row has one. It starts no worker and writes no run. |
| any other open status | Refuses as `run_active` (exit 2). After building, `next_command` is `factory resume <ticket>`. A `timeout` with no run-folder `plan.md` names `factory resume <ticket> --minutes +15`. Any other stop that has not reached building names `factory abandon <ticket>`. |

`factory approve` only records the approval; `factory run` is what builds. On an `awaiting_approval` run the gates run in this order, and a refusal leaves the status at `awaiting_approval`:

1. The approval must match the current `plan.md`: `approval_missing` or `plan_changed_since_approval`.
2. `ticket.json` must exist, and the ticket re-read from the ticket system must hash like it. A change is `ticket_changed`, the message names the counted fields (`summary`, `description`, `acceptanceCriteria`, `status`) that differ, and one `ticket_check` event `{ ok: false, changed }` is written. Evidence counts too, as `evidence`: the copy in the run folder, and the file it came from or the one passed with `--evidence`, must have the stored sha256. An original that was deleted is not a change. A mockup counts the same way, as `mockup`. A missing or unreadable snapshot is `ticket_snapshot_missing`.
3. [Preflight](/reference/preflight) runs once more, before any worker. A drift is `config_drift`.

The build then reads the plan and the context pack, checks that the run may start (`worktree_busy`, `worktree_overlap`), runs the repo's `install` command once in the worktree (the command comes from the repo config and runs through the shell with the caller's permissions: the repo config is trusted, and the install is not sandboxed), and runs one builder step (step id `build`, role `builder`) under write scope and the run's caps. With several plan parts, the steps from here to the review run [part by part](/reference/run-state#a-plan-with-several-parts-fac-329). A clean step writes `evidence/diff.patch` (the worktree against the run's base commit, untracked files included). The configured gates then run in the worktree. A failing gate is sent back to the builder up to `caps.<flow>.fix_loops` times, 2 by default (fix-1, fix-2); the next failure exits 1 as `gates_failed` and the report names the gate. When the gates pass, verifying starts. If the plan has a test criterion and the merged config has no `gates.test_report`, the run stops at once as `needs_human` (`verify_failed`, `where` `gates.test_report`) before any `verify-fix` step. Otherwise plan conformance and the acceptance-criterion check run. A failing verifier is sent back to the builder within the same limit, counted separately (verify-fix-1, verify-fix-2); the next failure exits 1 as `verify_failed` and the report names every failing row of the check. When the verifiers pass, the reviewer runs in reviewing. The step is read-only and the model is models.reviewer. An approve that fails the consistency check is treated as changes requested. Changes requested go back to the builder within the same limit (review-fix-1, review-fix-2); the gates and both verifiers run again in reviewing; the next time exits 1 as review_failed. A consistent approve moves the run to opening_pr. Factory commits, pushes `factory/<ticket>-<run-id>` (the whole run id), opens one draft pull request ([what it shows](/reference/review#the-draft-pull-request)), writes the report, moves the run to passed, and exits 0. The message names the pull request number, the branch, and the url. A plan with several parts opens [one draft per part](/reference/review#a-stack-with-one-draft-per-plan-part-fac-330): the message lists them and says whether they are linked, and `data` adds `pull_requests` and `stacked`. A failed commit, a missing origin, a failed push, or a failed open exits 1 as pr_commit_failed, pr_remote_missing, pr_remote_invalid, pr_push_failed, or pr_open_failed, and a failed link of several drafts as pr_link_failed. The run is needs_human and the message names the branch. No draft_pr row is written for a draft that did not open. A fix that changed the tree writes `evidence/diff.patch` again before the next check. If the diff cannot be produced, or `evidence/diff.patch` cannot be written, the run still moves to `needs_human` and the command exits 1 as `evidence_diff_failed`. The worktree is kept. That stop's `next` names `factory resume <ticket>`, which re-enters the build, skips the done build step, and can save the diff. A later `factory run` is still `run_active` (the table row above) and that refusal still names `factory resume`. The three git calls buffer at most 256 MiB; a larger diff takes the same stop. A `breach` is `build_breach` (exit 3). Any other stop, `budget` and `timeout` included, is `build_stopped` (exit 1) and keeps the worktree. A failed install is `worktree_install_failed`, and the run stays `awaiting_approval` so the command can be run again.

### `factory refine <ticket>`

```sh
cd path/to/example-frontend
factory refine FE-123
factory refine FE-123 --ref screenshot.png --ref sketch.jpg
```

Flow C, for any readable ticket. The [router](/reference/router#flow-c-refinement-fac-254) sends a ticket that is not ready to build here, and you can also [ask for it yourself](/reference/router#asked-for-with-factory-refine-fac-327). In order, it:

1. Reads the ticket and routes it as flow C, whatever its labels, words, criteria or tier say. Incomplete `risk_tiers` are refused as `route_refused` (exit 2) and start no run.
2. Starts a flow C run under `caps.C`, runs preflight, and in `context` writes `ticket.json` and `context/pack.json` and makes a worktree at the checkout's HEAD. It installs nothing.
3. In `grilling`, runs one read-only step, `grill`, with `models.planner`. Any file it writes ends the run as `breach` (exit 3). A malformed reply is asked for once more; the second stops the run `needs_human` (exit 1, `refine_stopped`) and no file is written. A citation the base commit does not hold, or a UI ticket whose criteria miss the empty, loading or error state, is treated the same way and stops as `refine_unverified` ([verifier](/reference/flow-c#verifier-fac-256)).
4. Checks the reply, numbers it and writes three files to `runs/<runId>/`.
5. When the `grill` reply says the ticket changes what a user sees (`ui`), draws the [mockup](#mockup-fac-257) in `mockup`. A ticket without UI skips this.
6. Writes a `mockup_pause` event, moves the run to `awaiting_mockup_approval` and exits 0. Nothing runs while it waits. `next_command` is `factory resume <ticket> --approve` when no question is open, and null otherwise. Answer with [`factory resume --approve` or `--changes`](/reference/resume#mockup-pause-flow-c).

`--ref <file>` (repeatable) passes a PNG, JPEG or WebP image of at most 10 MiB as visual context. A missing, unreadable or other file exits 2 (`reference_invalid`) before the ticket is read. The files are copied to `context/refs/` and the mockup prompt names the copies. No model CLI factory drives has a confirmed image input ([D-6](/reference/decisions)), so whether the model looks at them is not verified. Images attached to the ticket are not read.

| File | Holds |
| --- | --- |
| `decisions.md` | Answers from the code, each with at least one `file:line`, and `You Decide` entries: low-stakes defaults with the cited precedent and how to undo them |
| `refined-acs.md` | Numbered criteria, each marked `[test]` or `[manual]` with its check, then the open risks and what is out of scope |
| `questions.md` | Open questions under Product, UX, T2 and Conflicts, numbered across the groups, each with a recommended answer |

```mermaid
flowchart LR
  C["createRefineCommand"] --> E["enterRefine in src/run/refine.ts"]
  T["TicketSource.fetchTicket"] --> E
  E --> K["context/pack.json and worktree"]
  K --> S["runSteps: grill, read only"]
  S --> P["parseGrill in src/refine/grill.ts"]
  P -->|"valid"| F["decisions.md, refined-acs.md, questions.md"]
  P -->|"malformed twice"| N["needs_human, no files"]
```

#### Mockup (FAC-257)

A read-only step (`mockup-v1`, `models.planner`) replies with frames as JSON. Factory checks the reply (only frames, rectangles, ellipses, lines and text; no layer named as an annotation or callout) and draws it through [FigCraft's MCP server](https://github.com/storytold/figcraft/blob/main/docs/mcp.md), started as `figcraft-cli mcp --headless` with both `--automation-read-root` and `--automation-write-root` set to the run folder, no `--automation-allow-server`, and only `PATH`, `HOME`, `TMPDIR` and `LANG` in its environment. Set `figcraft.command` when the binary is not on `PATH`.

Before anything is saved, factory reads each frame back and compares the boxes of sibling layers. An overlap sends the step back with the pairs; a third overlapping drawing exits 1 as `mockup_overlap`. A clean one is saved as version `<ticket> v1` in `mockup.figcraft`, then exported as one PNG per frame under `mockup/`, and a `mockup_exported` event records the version id and the paths.

```mermaid
flowchart LR
  S["runMockup in src/run/mockup.ts"] --> R["runSteps: mockup-v1, read only"]
  R --> C["connectFigcraft in src/ports/figcraft.ts"]
  C --> D["create_node, get_node"]
  D --> O["findOverlaps"]
  O -->|"overlap"| R
  O -->|"clean"| V["file.saveVersion, save_file, export"]
  V --> E["mockup_exported event"]
```

The pure-UI check reads layer names only: a note drawn under an ordinary name passes it.

The ticket is read once and never written: `TicketSource` has no write method. The citations are checked for shape only, so a cited file or line may not exist. A plain `factory resume` does not continue a flow C run; [`--approve` and `--changes`](/reference/resume#mockup-pause-flow-c) answer it.

### `factory review <url>`

```sh
cd path/to/example-frontend
factory review https://github.com/owner/repo/pull/7
factory review https://github.com/owner/repo/pull/7 --ticket FE-123
```

Run it from a checkout whose origin is the pull request's repository. In order, it:

1. Refuses anything but `https://github.com/<owner>/<repo>/pull/<n>` (`pull_request_url_invalid`), and a PR of another repository (`pull_request_repo_mismatch`), both exit 2.
2. Reads the pull request with `gh pr view`.
3. Refuses as `review_exists` (exit 2) when this head commit already has a `passed` review, and names its `review.md`.
4. Takes the ticket key from `--ticket`, or the first key in the title, then the head branch, then the body. With none, the run stops `needs_human` (exit 1, `ticket_not_linked`) before any worktree or agent call.
5. Reads the ticket, runs preflight, and writes `ticket.json` and `pull_request.json`.
6. With empty acceptance criteria, stops `needs_human` (exit 1, `criteria_empty`) with the three questions, before any model call.
7. Runs `git fetch origin pull/<n>/head`, makes a worktree at the head commit and runs `install` there once. Then it fetches the base branch and writes `git diff <base>...<head>` to `evidence/diff.patch`. Your checkout's files and branches do not change.
8. In `gating`, runs every configured gate in the worktree. A red gate does not stop the review, and nothing is fixed. Each gate stores its check row and log.
9. In `reviewing`, runs one read-only step, `review-1`, with `models.reviewer`. It gets the numbered criteria, the diff and the gate results, and no plan, and names the file and line that show each criterion. No step may write a file, whatever `role_write_globs` says; a write ends the run as `breach` (exit 3). The verdict is stored as a `review` event with a row `ac-<n>` per criterion. A finding without a file and line makes the outcome `changes_requested`. A malformed reply is asked for once more; the second stops the run `needs_human` (`review_stopped`).
10. Runs one read-only step, `filter-1`, with `models.filter`, on the reviewer's findings, the diff and the worktree. Code drops a finding first, with the reason `no such line`, when it names no file and line, when the file is not at the head commit or when the line is past its end; the model is not asked about it and cannot bring it back. For each other finding the reply is `keep`, `low_confidence` or `drop` with a one-line reason. A number that matches no finding is ignored; a reply without a decision for some finding is malformed and asked for once more. With nothing left to judge, the step is skipped. All findings and decisions are stored as a `review_filter` event, and `report.md` lists the dropped ones. The cost of both steps counts against the flow F cap.

11. In `drafting`, writes `review.md` and `review.json`, copies it to the clipboard, writes `report.md` and passes the run (exit 0). See [Review flow](/reference/review-flow).

In the unpacked `todo-v1` sample, `factory review https://github.com/factory-sandbox/todo-app/pull/1` reviews the local branch `review/todo-v1` and needs no remote, `gh` or `acli`. See [Sandbox](/reference/sandbox#the-bug-task-and-the-review-task-fac-132).

`install` and the gates run the pull request's own code on your machine with your permissions, so review only pull requests you would check out yourself.

The run is flow `F` with route rule `command:review`. `runs.ticket` holds the PR URL, and the run folder and worktree are under `pr-<n>`. An unfinished earlier run of the same PR is abandoned as `superseded`. Reviews do not count toward the two-run worktree limit.

`factory resume` does not continue a review; run `factory review` again.

### `factory resume <ticket>`

```sh
cd path/to/example-frontend
factory resume FE-123
factory resume FE-123 --from verify
factory resume FE-123 --skip-explorer
factory resume FE-123 --cap '+$2'
factory resume FE-123 --minutes +15
```

`resume` finds the repo from the current folder the same way `kill` does, then takes the one run of that repo and ticket that is not `passed`, `approved`, `refused`, `breach` or `abandoned`. It rechecks the plan hash, then continues that run through the real pipeline at the phase it left: build, gates, verifiers, review and the draft pull request. A planning `timeout` with no run-folder `plan.md` skips that hash check and re-runs the planner; a clean retry stops at `awaiting_approval` with `next_command` `factory approve <ticket>`. A `factory revise` that stopped goes back to `awaiting_approval` with the plan from before it, builds nothing and has `next_command` null. A review fix from before the stop is checked again, a done review step runs again unless the run [stopped in the explorer](/reference/resume#a-stop-in-the-explorer), and a flow A run is not `passed` without an approving `review` event and a `draft_pr` event. A run that was `killed` or stopped for another reason goes back to the phase it left. `--from` may name a later phase. A clean resume exits 0 with the opened-pull-request message and `next_command` null. A `build` step that stops `needs_human` exits 1, names the step, the model and the agent text, and keeps `next_command` as `factory status <ticket>`.

| Flag | Meaning |
| --- | --- |
| `--from <step>` | Enter at this step or phase. `write_tests` and `build` are step ids (`build` reruns only that step). `building` reruns `write_tests` and `build`. `explore` checks every acceptance criterion in the app again, without a review. `gate`, `verify`, `review` and the phase names `reproducing`, `gating`, `verifying`, `reviewing` and `opening_pr` enter that phase. A fix or review step id is `step_unknown`. A phase the run already left is `from_behind`. |
| `--skip-explorer` | Do not start the [explorer](/reference/review#the-explorer). Criteria without a saved verdict become `not checkable`, and the draft pull request opens. |
| `--cap +$N` | Add N dollars (`+$2`, `+$0.50`) to the run's dollar cap. Use single quotes, `--cap '+$2'`, because `$` is special in a shell. Nothing raises the cap automatically. |
| `--minutes +N` | Add N whole minutes above zero (`+15`) to the wall-clock allowance. `--cap +$N` does not add minutes. Dollars do not extend minutes. A `timeout` resume needs this flag, except after a stopped revise. |
| `--approve` | The same as `factory approve <ticket>`, with the same message and `data`. `--client <name>` goes with it and with nothing else. |
| `--changes "<text>"` | The same as `factory revise <ticket> --changes "<text>"`. The text follows the ticket, `factory resume <ticket> --changes "<text>"`; `--changes=<text>` is refused. |
| `--note <text>` | The text of `--changes`, as a flag. It goes with `--changes` only. |

On a flow C run `--approve` and `--changes` [answer the mockup pause](/reference/resume#mockup-pause-flow-c) instead, and `--changes` may take `--cap` and `--minutes`. Otherwise `--approve` or `--changes` with `--from`, `--cap`, or `--minutes`, `--approve` with `--changes`, `--skip-explorer` with `--approve`, `--changes` or `--from explore`, and `--client` without `--approve` are refused as `invalid_usage`. Only the envelope `command` differs from the command they alias.

A resume that opens the pull request has `next_command` null. One that stops before `passed` keeps `next_command` as `factory resume FE-123`, except a `build` step that stops `needs_human`, which uses `factory status FE-123`. Details, the order of work and the limits: [factory resume](/reference/resume).

### `factory status [ticket]`

```sh
factory status
factory status FE-123
factory status --json
```

`status` lists runs from the event log. It does not need a checkout or a repo config, and it does not check git. With no ticket it lists every active run and the 10 most recent finished runs, in every repo. With a ticket it lists only that ticket's runs, in every repo, and names the [plan part](/reference/status#plan-part) a run is in, such as `part 2 of 3`. Active runs (stored status is a phase) come first; recent runs follow, newest last event first. Each row shows ticket, repo, flow, stored status, current step, cost marked `reported` or `estimated`, and time since the last event. A run in a phase whose process is gone is marked `stale`; this is only shown, and nothing is written (the status is not changed to `interrupted`). With `--json`, `data` is `{ "schema_version": 1, "rows": [...], "disk": {...} }`; `disk` has the bytes of the worktrees, runs and db areas and their total, plus a `warning` above 10 GiB.

When `factory.db` is missing, it prints an empty list, leaves `disk` out and exits 0 without creating anything. A ticket that is not a Jira key such as `FE-123` is refused as `ticket_invalid` (exit 2), and nothing is written. Details, the text format and the JSON fields: [factory status](/reference/status).

### `factory inspect`

```sh
factory inspect
factory inspect --json
```

`inspect` serves a read-only page on `127.0.0.1` and prints `http://127.0.0.1:<port>`. Port `0` (the default) picks a free port. The process keeps serving. It does not check git and it does not write the event log. With `--json`, `data` is `{ "host": "127.0.0.1", "port": <bound> }`. A host other than `127.0.0.1` is `inspect_host_refused` (exit 2). A port already in use is `inspect_port_busy` (exit 2). When the listener can be named, the message includes `is already in use by pid`. The other process is not stopped. Details: [factory inspect](/reference/inspect).

### `factory outcome`

```sh
factory outcome FE-123 accepted_with_edits --reason style
```

`outcome` appends one row saying how the latest run of a ticket ended. It needs a checkout and a repo config, and only the runs of that checkout's repo count. The outcome is one of `accepted`, `accepted_with_edits`, `rejected` or `abandoned`. `--reason` is one of `style`, `tests`, `behaviour`, `scope`, `incomplete` or `superseded`. It is required except for `accepted`, and a listed reason is allowed on `accepted` too. `--note "<text>"` is optional. A blank `--reason` or `--note` is the same as leaving it out.

The run is the ticket's one run in this repo that is not `passed`, `approved`, `refused`, `breach` or `abandoned`, which includes a stopped run such as `needs_human` or `killed`; when there is none, it is the newest `passed`, `approved`, `refused`, `breach` or `abandoned` run. A run still in a phase is refused as `run_not_ended`, and nothing is recorded. A stopped run, such as `needs_human` or `killed`, counts as ended. The row is append-only: a second recording is a second row, and the newest row counts. The note is redacted before it is stored. When the run folder is still there, `report.md` is rewritten with an `## Outcome` section; when it is gone, the row is still recorded.

On success the message is `Recorded accepted_with_edits (style) for FE-123 (run run-1).`, `next_command` is `factory status FE-123`, and `data` has the keys `outcome`, `reason`, `run_id` and `note`, with `null` for a missing reason or note. A bad outcome, reason or ticket, a missing reason, a missing run or a run in a phase exits 2 and writes nothing. `factory status <ticket>` shows the newest outcome, and an `abandoned` row lets `factory clean` remove the worktree.

### `factory clean`

```sh
factory clean
factory clean --json
```

`clean` walks every run in the event log and removes a worktree when every pull request of the run merged, the run was abandoned, or a `breach` or `refused` run has `ended_at`. There is no age wait. Run folders stay. A recorded worktree path is left when a newer run still needs it. A run in a phase counts as needing it. The merge time comes from `gh pr view`. A missing `gh`, a failed read, or a pull request that is not merged leaves that worktree, and a file's modification time is not used. It keeps every event row. It prints what it removed and the disk use per area, with a soft warning above 10 GiB (exit 0). It does not need a checkout and does not check git. When `factory.db` is missing it exits 0 and creates nothing. Details: [factory clean](/reference/clean).

## `--json`

With `--json`, stdout holds exactly one JSON document followed by a newline. A successful result writes nothing to stderr. A failure still writes the human message there. Without `--json`, the message goes to stdout on success and to stderr on failure.

```json
{
  "schema_version": 1,
  "command": "version",
  "ok": true,
  "exit_code": 0,
  "message": "factory 0.1.0",
  "errors": [],
  "next_command": null,
  "data": { "version": "0.1.0" }
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `schema_version` | `1` | Changes only when a field is removed or changes meaning |
| `command` | string | The command name; `""` when none was given |
| `ok` | boolean | `true` exactly when `exit_code` is 0 |
| `exit_code` | 0 to 4 | Same as the process exit code |
| `message` | string | The human text |
| `errors` | array | `{ code, message, where?, next? }` entries; empty on success |
| `next_command` | string or null | A next step, for example `factory help`. A command sets it on success too (`kill` after building and an unfinished `resume` set `factory resume FE-123`; a pre-approval `kill` sets `factory abandon FE-123`); the text output prints it as a `Next:` line |
| `data` | any, optional | Command-specific payload |

The output is checked against its schema (`CliOutputSchema` in `src/cli/schemas.ts`) before it is printed. If it does not match, nothing of it is printed; instead the process prints an `internal_error` envelope and exits 4.

## Exit codes

| Code | Name | Meaning |
| --- | --- | --- |
| 0 | `ok` | Done |
| 1 | `needsAttention` | Stopped and needs attention (`plan_stopped`) |
| 2 | `refused` | Refused, or the command was used wrongly |
| 3 | `breach` | A safety limit was breached (`plan_breach`) |
| 4 | `internal` | Internal error: a bug in the factory |

An uncaught error in a command is caught at the top and reported as `internal_error` with exit 4.

A command stopped by a signal prints no envelope and exits 130 (`SIGINT`, Ctrl-C), 143 (`SIGTERM`) or 129 (`SIGHUP`). It first kills the workers and gates it started. See [factory kill](/reference/kill#ctrl-c).

## Error codes

| Code | Exit | When | Next action |
| --- | --- | --- | --- |
| `no_command` | 2 | No command given | run `factory help` |
| `unknown_command` | 2 | The command is not in the table | run `factory help` |
| `unknown_flag` | 2 | A flag the command does not accept | run `factory help` |
| `invalid_usage` | 2 | Another argument problem, for example a stray argument or a second ticket for `status` | run `factory help` |
| `ticket_invalid` | 2 | `abandon`, `kill`, `plan`, `run`, `approve`, `revise`, `resume`, `outcome`, `dev-approve` or `status` got a ticket that is not a Jira key such as `FE-123`. Nothing is written | pass a ticket key such as `FE-123` |
| `checkout_invalid` | 2 | `abandon`, `kill`, `plan`, `approve`, `revise`, `resume` or `outcome` ran in a folder that is not inside a git checkout | run it from inside the work-repo checkout |
| `ticket_source_missing` | 2 | `plan` could not start `acli`; nothing was started | install acli, then run `factory plan` again |
| `ticket_source_unauthenticated` | 2 | `acli` is not signed in to Jira; nothing was started | run `acli jira auth login` yourself, then run `factory plan` again |
| `ticket_not_found` | 2 | `acli` could not show the ticket; nothing was started | check the key and your access, then run `factory plan <ticket>` again |
| `ticket_unreadable` | 2 | The `acli` response was not a ticket factory can map; nothing was started | check that `acli` can show the ticket, then run `factory plan <ticket>` again |
| `refinement_not_approved` | 2 | `plan` while the flow C run of the ticket is not approved; nothing was started | `factory resume <ticket> --approve`, or `factory status <ticket>` |
| `refinement_incomplete` | 2 | `plan` found a file of the approved flow C run gone; nothing was started | `factory refine <ticket>` |
| `refine_stopped` | 1 | The `grill` or a `mockup` step did not finish, or its reply was malformed twice | `factory abandon <ticket>`, then `factory refine <ticket>` |
| `refine_unverified` | 1 | The `grill` reply failed the citation or UI-state check twice | `factory abandon <ticket>`, then `factory refine <ticket>` |
| `refine_breach` | 3 | The `grill` or a `mockup` step wrote a file | `factory status <ticket>` |
| `reference_invalid` | 2 | A `--ref` file is missing, unreadable, not a PNG, JPEG or WebP, empty or over 10 MiB; nothing was started | pass another file |
| `figcraft_unavailable` | 1 | `figcraft-cli` could not be started; the run is `needs_human` | set `figcraft.command`, `factory abandon <ticket>`, then refine again |
| `figcraft_failed` | 1 | FigCraft refused a call, exited or did not answer in 120 seconds; the run is `needs_human` | `factory abandon <ticket>`, then refine again |
| `mockup_overlap` | 1 | The third drawing still had overlapping layers; the run is `needs_human` and nothing was exported | `factory abandon <ticket>`, then refine again |
| `route_refused` | 2 | `plan` refused the route: `risk_tiers` is empty or missing (`refine` refuses this too), tier T2, a ticket labelled `epic`, a flow M2 does not run, or a ticket that [needs flow C first](/reference/router#flow-c-refinement-fac-254); no worktree was made | the line in `next`; for `risk_tiers`, run `factory init` |
| `route_questions` | 1 | `plan` found empty acceptance criteria on a flow H, F or G ticket; the message holds three questions | answer them on the ticket, then plan again |
| `route_deployed_only` | 1 | `plan` found a bug that needs a deployed app or other repositories; no worktree was made | `factory plan <ticket> --replace --evidence <file>`, or handle the bug by hand and `factory abandon <ticket>` |
| `base_unreadable` | 2 | git could not read the reproduction test file of a flow E plan at the base commit, during `plan`, `run`, `revise` or `approve` | check that the base commit is still in the repo, then run the command again |
| `plan_invalid` | 1 | `plan.md` failed the plan contract twice; the message names the key, path or criterion. `factory approve` and the build of `factory run` refuse an invalid plan with the same code and exit 2 | read the error, then run `factory plan <ticket>` again; after a revise, `factory resume <ticket>`, then `factory revise <ticket>` again |
| `plan_stopped` | 1 | The plan step stopped before approval. A tool refusal on the captured output adds `The agent refused` to the message | `factory status <ticket>` |
| `plan_breach` | 3 | The plan step stopped as `breach` | `factory status <ticket>` |
| `repo_config_missing` | 2 | No repo config matches the checkout (see [Factory config](/reference/factory-config)) | run `factory init` |
| `repo_name_invalid` | 2 | `plan`, `run`, `kill`, `abandon`, `resume`, `approve`, `outcome` or `dev-approve` matched a repo config whose name is not a slug, or `init` ran in a checkout folder that is not a slug. Nothing is written | rename the file to a slug, for example `my-app.yaml` |
| `config_missing` | 2 | `<home>/config.yaml` does not exist | run `factory init` |
| `model_missing` | 2 | `plan`, or the planning path of a first `run`, found no planner model in the config, or the build of `run` no builder model | run `factory init` |
| `init_present` | 2 | `init` wrote nothing because the files are already there | edit the existing files; `init` never overwrites |
| `run_not_found` | 2 | No running or stopped run for that repo and ticket (`abandon`, `approve`, `revise` and `outcome` too); nothing was signalled or written | check the ticket and the checkout |
| `outcome_invalid` | 2 | `outcome` got an outcome that is not `accepted`, `accepted_with_edits`, `rejected` or `abandoned`; nothing was written | pass one of the listed outcomes |
| `reason_invalid` | 2 | `abandon` or `outcome --reason` is not `style`, `tests`, `behaviour`, `scope`, `incomplete` or `superseded`; nothing was written | pass one of the listed reasons |
| `reason_required` | 2 | `outcome` other than `accepted` got no `--reason`, or a blank one; nothing was written | pass `--reason` with one of the listed reasons |
| `run_not_ended` | 2 | `outcome` on a run that is still in a phase; nothing was written | wait until the run has left its phase, then run `factory outcome` again |
| `run_not_resumable` | 2 | `resume` on a run that is `passed`, `approved`, `refused`, `breach` or `abandoned`; nothing was started | start a new run for the ticket |
| `run_in_use` | 2 | `resume`, `run` or `revise` on a run that another live factory command works on; nothing was started | wait until it ends, or `factory kill <ticket>`, then run it again |
| `phase_unknown` | 2 | `resume` on a stop whose phase the event log does not name; nothing was started | `factory abandon <ticket>`, then `factory plan <ticket>` |
| `plan_not_started` | 2 | `resume` on a run still in `preflight` or `routing`, or in `planning` with no `plan.md`, or on a stop that left `preflight` or `routing`; nothing was started | `factory abandon <ticket>`, then `factory plan <ticket>` |
| `step_unknown` | 2 | `resume --from` names a step the pipeline does not have | pass one of the listed steps |
| `review_not_approved` | 2 | `resume --from explore` when the last review did not approve the change; nothing was started | `factory resume <ticket>` |
| `parts_unfinished` | 2 | `resume --from explore` or `--from opening_pr` before the last plan part has an approved review; nothing was started | `factory resume <ticket>` |
| `part_commit_failed` | 1 | git refused the commit of a plan part | `factory status <ticket>` |
| `from_behind` | 2 | `resume --from` names a step in a phase the run already left | pass a step of the current or a later phase |
| `cap_invalid` | 2 | `resume --cap` is not a plus sign and a dollar amount above zero | pass `--cap '+$2'` |
| `cap_reached` | 2 | `resume` on a run whose spend already reaches its dollar cap; the message names the amount spent | pass `--cap '+$N'` |
| `minutes_invalid` | 2 | `resume --minutes` is not a plus sign and a whole number of minutes above zero | pass `--minutes +15` |
| `minutes_required` | 2 | `resume` on a `timeout` run with no `--minutes`; nothing was stopped or written | pass `--minutes +15` |
| `minutes_reached` | 2 | `resume --minutes` still leaves the active time at or over the new cap; nothing was stopped or written | pass a larger `--minutes +N` |
| `worktree_missing` | 2 | `resume` found no worktree for the run; none is created | restore the worktree or start a new run |
| `approval_missing` | 2 | `resume`, or `run` on an `awaiting_approval` run, that has no recorded approval | record an approval first (`factory approve <ticket>`) |
| `plan_changed_since_approval` | 2 | `resume`, or `run` on an `awaiting_approval` run, whose `plan.approved` or `approvals` row does not match the current `plan.md` | `factory approve <ticket>` |
| `run_passed` | 2 | `run` on a run that already `passed`; the message names the draft pull request number, and its url when stored | none; no run is started |
| `run_active` | 2 | `run` on an open run that is not `awaiting_approval` | `factory resume <ticket>` after building; `factory resume <ticket> --minutes +15` for a planning `timeout` with no `plan.md`; otherwise `factory abandon <ticket>` |
| `ticket_changed` | 2 | `run` re-read the ticket and a counted field, the evidence file or the mockup, differs from `ticket.json`; the message names the fields | `factory plan <ticket>`, with `--replace` and `--evidence <file>` or `--mockup <file>` when the run has them |
| `evidence_missing`, `evidence_type`, `evidence_too_large` | 2 | The `--evidence` file is not there, is not an accepted type, or is over 1 MiB | pass another file |
| `mockup_missing`, `mockup_type`, `mockup_unreadable`, `mockup_too_large` | 2 | The `--mockup` file is not there, is not a PNG, is damaged or unreadable, or is over 10 MiB | pass another file |
| `evidence_not_bug` | 2 | `--evidence` on a ticket that is not flow E | label the ticket as `bug`, or plan without the flag |
| `ticket_snapshot_missing` | 2 | `run` found no readable `ticket.json` | `factory plan <ticket>` |
| `pr_commit_failed` | 1 | The commit was not made. Nothing was pushed. A resume does not fail here for a commit this run already made. | `factory status <ticket>` |
| `pr_remote_missing` | 1 | The commit was made. The work repo has no origin. Nothing was pushed. | `factory status <ticket>` |
| `pr_remote_invalid` | 1 | The commit was made. The origin is not a code-host URL. Nothing was pushed. | `factory status <ticket>` |
| `pr_push_failed` | 1 | The push failed. The message includes the host error and the branch. No draft pull request. The commit is kept, and `factory resume <ticket>` pushes it. | `factory status <ticket>` |
| `pr_open_failed` | 1 | The push succeeded and the open failed, or the pull request body could not be built. The message says so and names the branch. No `draft_pr` row for it. With several plan parts the message also says how many drafts are open. `factory resume <ticket>` opens only the missing ones. | `factory status <ticket>` |
| `pr_link_failed` | 1 | Every draft of a plan with several parts is open, and linking them as a stack failed. `factory resume <ticket>` tries the link again. | `factory status <ticket>` |
| `test_one_missing` | 1 | A flow E run needs `gates.test_one` and the repo config does not set it; the run is `needs_human` | `factory status <ticket>` |
| `cannot_reproduce` | 1 | No attempt gave a failing reproduction test; the report lists the attempts | `factory status <ticket>`; then add the steps, data and expected result to the ticket and run `factory plan <ticket> --replace` |
| `repro_stopped` | 1 | The `write_repro` step or its test run stopped as `budget`, `timeout` or another stop; the worktree is kept | `factory status <ticket>` |
| `repro_breach` | 3 | The `write_repro` step changed a file other than the planned test; the message names it | `factory status <ticket>` |
| `root_cause_missing` | 1 | The build reply of a flow E run had no valid `root_cause` twice; the run is `needs_human` | `factory status <ticket>` |
| `build_stopped` | 1 | The build step stopped as `budget`, `timeout` or another stop; the worktree is kept | `factory status <ticket>` |
| `build_breach` | 3 | The build step stopped as `breach`; the message names the files it changed | `factory status <ticket>` |
| `gates_failed` | 1 | A gate failed after two fix attempts; the run is `needs_human` and the message names the gate | `factory status <ticket>` |
| `fix_stopped` | 1 | A fix step stopped as `budget`, `timeout` or another stop; the worktree is kept | `factory status <ticket>` |
| `fix_breach` | 3 | A fix step stopped as `breach` | `factory status <ticket>` |
| `verify_failed` | 1 | A verifier failed after two fix attempts, test criteria cannot be checked because `gates.test_report` is unset, or the UI of a run with a mockup could not be captured; the run is `needs_human` and the message names the check or the config key | `factory status <ticket>` |
| `verify_fix_stopped` | 1 | A verify fix step stopped as `budget`, `timeout` or another stop; the worktree is kept | `factory status <ticket>` |
| `verify_fix_breach` | 3 | A verify fix step stopped as `breach` | `factory status <ticket>` |
| `verify_breach` | 3 | A verifier round changed a file; role `verifier` may change nothing | `factory status <ticket>` |
| `review_failed` | 1 | A third changes-requested round; the run is `needs_human` and the message names the blocking findings or the first problem | `factory status <ticket>` |
| `review_stopped` | 1 | A review step stopped as `needs_human`, `budget`, `timeout` or another stop; the worktree is kept | `factory status <ticket>` |
| `review_breach` | 3 | A review step stopped as `breach`; role `reviewer` may change nothing | `factory status <ticket>` |
| `explore_stopped` | 1 | The [explorer](/reference/review#the-explorer) failed twice, waits for a login, found files that changed during that wait, or stopped at a cap; the worktree is kept | the command that the message names |
| `explore_breach` | 3 | The explorer step stopped as `breach`; it may change nothing | `factory status <ticket>` |
| `review_fix_stopped` | 1 | A review fix step stopped as `budget`, `timeout` or another stop; the worktree is kept | `factory status <ticket>` |
| `review_fix_breach` | 3 | A review fix step stopped as `breach` | `factory status <ticket>` |
| `evidence_diff_failed` | 1 | `evidence/diff.patch` could not be saved after the build or a fix step, or right before a review (git could not diff the worktree, or the file could not be written); the run is `needs_human` and the worktree is kept | `factory status <ticket>` |
| `not_awaiting_mockup_approval` | 2 | `resume --approve` on a flow C run that is not `awaiting_mockup_approval`, or `resume --changes` on one that never paused; nothing was changed | `factory status <ticket>` |
| `refine_not_resumable` | 2 | A plain `resume` on a flow C run; nothing was started | `factory resume <ticket> --approve` or `--changes`, or `factory abandon <ticket>` when it never paused |
| `not_awaiting_approval` | 2 | `approve` or `revise` on a run that is not `awaiting_approval`; nothing was written | `factory status <ticket>` |
| `plan_missing` | 2 | `approve` or `revise` found no run-folder `plan.md` | `factory plan <ticket>` |
| `pack_missing` | 2 | `approve`, `revise` or the build of `run` found no readable `context/pack.json` | `factory plan <ticket>` |
| `plan_not_approvable` | 2 | `approve` on a plan with a blocking question; the message lists the questions | `factory revise <ticket> --changes "..."` |
| `client_invalid` | 2 | `approve --client` is not 1 to 32 characters of letters, digits, `.`, `_` or `-`, starting with a letter or digit | pass for example `--client opencode` |
| `changes_missing` | 2 | `revise` got no `--changes` text, or only blanks | pass `--changes "..."` |
| `revision_limit` | 1 | `revise` on a run that already used its 2 revisions; the run is now `needs_human` | `factory status <ticket>` |
| `run_killed` | 1 | the run was stopped by `factory kill` or `factory abandon` while this command worked on it; nothing more was started | `factory status <ticket>` |
| `illegal_transition` | 2 | `kill` on a run that is stopped for another reason and has nothing running, or final; nothing was signalled | see [Run state](/reference/run-state) |
| `node_too_old` | 2 | Node.js older than 22.13 | install Node.js 22.13 or newer |
| `git_missing` | 2 | `git --version` could not be run | install git 2.40 or newer |
| `git_too_old` | 2 | git older than 2.40, or its version could not be read | update git to 2.40 or newer |
| `inspect_host_refused` | 2 | `inspect` was given an `inspector.host` other than `127.0.0.1`; nothing was bound | set `inspector.host` to `127.0.0.1` |
| `inspect_port_busy` | 2 | `inspect` found `inspector.port` already in use and names the holding pid when `lsof` can see it; nothing was written and the other process is not stopped | set `inspector.port` to `0`, or stop the other process |
| `db_schema_older` / `db_schema_newer` | 4 | `status` or `inspect` found an event log with another schema version; nothing was written | see [Event log](/reference/event-log) |
| `internal_error` | 4 | An uncaught error, or output that failed its schema | none; report it as a bug |

The path codes `factory_home_relative` and `protected_folder` (see [VitePress config](/reference/configuration#factory-paths)) use the same envelope when a command reports them.

## Git check

The default check runs `git --version` once: fixed arguments, no shell, a 5 second timeout. Tests inject a fake instead, so they never start git.
