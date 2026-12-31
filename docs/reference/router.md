---
title: Router (FAC-70)
description: How factory plan classifies a ticket into a flow and a tier, which rule it records, what each flow refuses, and the order of the decisions.
---

# Router

`route(ticket, riskTiers, { evidence, mockup, refined, refine })` in `src/router/route.ts` is a pure function: no I/O, no git, no model call. `factory plan` calls it once after the ticket is read and before any preflight, run folder or worktree. It records the flow and tier on the run and writes one `route` event (flow, tier, size, clarity, `ui_involvement`, `contract_need`, rule, decision, reason, next, paths). See [factory plan](/reference/cli#factory-plan-ticket).

The Developer confirms the route by approving the plan. There is no separate confirmation step.

## Tier of a path

Paths come from the summary, description and acceptance criteria: backtick spans first, then bare words. Labels are not paths. Absolute paths, `..` segments, URLs and anything with `\`, `:` or `@` are dropped. Nothing checks that a path exists.

Each path is checked against the `risk_tiers` lists of the repo config: T2 globs, then T1, then T0. Lists can overlap. The highest tier wins: T2 > T1 > T0. For example `src/readme.md` matches `**/*.md` (T0) and `src/**` (T1), so it is T1. Several paths take the highest tier.

A path that no list matches is T2. A ticket with no extracted path is T2, unless it has an [approved flow C run](#planning-from-an-approved-run-fac-259). The rule then ends in `tier:unmatched`. Flow H has its own [tier rule](#flow-h-chores-fac-242).

`risk_tiers` is required: `T0`, `T1` and `T2` must each be a non-empty list. Otherwise the run is refused as `risk_tiers_missing` before labels or paths are read. Extra keys are ignored. Run `factory init` to write the starter lists.

The next action is: Run `factory init` from the work-repo checkout to write starter risk_tiers.

## Flow

Labels first (trimmed, lower-case, array order, the first known one wins), then keywords, then flow A. Flows C, D, A and E [stack](#flow-c-refinement-fac-254): when the first hit is one of them, the hit that comes first in that order wins. The rule is `<flow rule>+tier:<T0, T1, T2, unmatched or refined>`.

| Label | Flow | Flow rule |
| --- | --- | --- |
| `flow-a` | A | `label:flow-a` |
| `flow-c` | C | `label:flow-c` |
| `flow-d` | D | `label:flow-d` |
| `flow-e` | E | `label:flow-e` |
| `flow-f` | F | `label:flow-f` |
| `flow-g` | G | `label:flow-g` |
| `flow-h` | H | `label:flow-h` |
| `bug` | E | `label:bug` |
| `regression` | E | `label:regression` |
| `review` | F | `label:review` |
| `chore` | H | `label:chore` |
| `spike` | G | `label:spike` |
| `contract` | D | `label:contract` |
| `refinement` | C | `label:refinement` |

The label `epic` is not a flow. `factory plan` and `factory run` refuse such a ticket with `Epics are not supported yet.` and the rule `label:epic+tier:<tier>`, whatever else it says. The refused run is recorded as flow A. [`factory refine`](#asked-for-with-factory-refine-fac-327) takes it.

There is no flow B. A `flow-b` label or a phrase such as `large story` is not a signal, and the size of a ticket is never a reason to refuse it. Old runs recorded as flow B still open in `factory status` and `factory inspect`.

Keywords are case-insensitive phrases with a non-alphanumeric boundary. Table order is priority, not the order in the text.

| Phrase | Flow | Flow rule |
| --- | --- | --- |
| `refinement` | C | `keyword:refinement` |
| `api contract` | D | `keyword:api contract` |
| `regression` | E | `keyword:regression` |
| `pull request review` | F | `keyword:pull request review` |
| `spike` | G | `keyword:spike` |
| `prototype` | G | `keyword:prototype` |
| `lint autofix` | H | `keyword:lint autofix` |
| `dependency bump` | H | `keyword:dependency bump` |

No label and no keyword gives flow A with the rule `default:A`.

## Flow H chores (FAC-242)

Flow H is a small chore: a patch or minor dev dependency bump, or a lint autofix. It is accepted at T0 only.

First the router looks for a risky change in the summary, description and criteria (H-3). Case and backticks are ignored. A negated mention such as `no new dependencies` is not a signal. A hit makes the ticket T2, and the rule is `<flow rule>+<signal>`.

| Signal | What the text says | Reason |
| --- | --- | --- |
| `chore:major` | two versions with different majors, such as `9.x to 10.0.0`, or `major bump`, `major upgrade`, `major update` or `major version` | A major version bump is T2, so flow H refuses it. |
| `chore:runtime` | `runtime dependency`, `production dependency`, or `to`, `in`, `into` or `under` `dependencies` | A runtime dependency change is T2, so flow H refuses it. |
| `chore:new-package` | `new package` or `new dependency`, `add` or `install` a package or dependency, or `add <name> to devDependencies` | A new package is T2, so flow H refuses it. |

With no signal, a ticket whose only paths are `package.json`, `package-lock.json`, `pnpm-lock.yaml` or `yarn.lock` at the repo root, or that names no path, is T0. Any other set of paths takes the [usual tier](#tier-of-a-path), so `package.json` beside `tsconfig.json` is still T2. The starter `risk_tiers` do not change.

The router reads only the ticket, not the manifest. A bump of a package that is already a runtime dependency passes when the ticket does not say so.

## Flow C refinement (FAC-254)

A ticket that is not ready to build goes to flow C first. The flows stack in the order C, D, then A or E, so flow C wins over any of the others, whatever the label says. Flows F, G and H are not checked. The router looks for, in this order:

| Signal | Rule |
| --- | --- |
| a `flow-c` or `refinement` label, or the word `refinement` | the flow rule above, such as `label:refinement` |
| empty acceptance criteria | `flow-c:empty-criteria` |
| criteria that contain `tbd`, `tbc`, `to be decided`, `to be defined`, `to be confirmed`, `user-friendly`, `intuitive`, `looks good`, `looks nice`, `looks better` or `works well` | `flow-c:vague:<phrase>` |
| a criteria line that ends in `?`, or `open question` (also `open UX question`, `unresolved question`) anywhere in the text | `flow-c:open-question` |
| a `.css`, `.scss`, `.html` or `.vue` path and no `--mockup` | `flow-c:ui-without-mockup` |

Text in backticks in the criteria is skipped, and so are `no open questions` and `Open questions: none`. A bug (flow E) is not checked for a mockup, because its fix restores a look that was already agreed. The phrase list is fixed, so criteria that are vague in other words pass.

The router accepts flow C at every tier, because flow C writes only to the run folder and a vague ticket often names no path.

`factory plan` and `factory run` build, so they refuse such a ticket as `route_refused` with a message like `FE-123 needs an approved Flow C run before it is built. The acceptance criteria are vague (tbd).` The run is recorded as flow C and `refused`.

```mermaid
flowchart LR
  T["ticket"] --> R["route() in src/router/route.ts"]
  A["readHandoff in src/run/handoff.ts: an approved flow C run"] --> R
  M["--mockup"] --> R
  R -->|"flow C, factory plan"| X["planTicket in src/run/enter.ts: route_refused"]
  R -->|"flow C, factory refine"| G["enterRefine in src/run/refine.ts"]
  R -->|"flow A or E"| P["plan step"]
```

A ticket with an `approved` flow C run, or a UI ticket with its mockup attached, is routed as if the signal were not there. [`factory refine <ticket>`](/reference/cli#factory-refine-ticket) starts the flow C run, and the refusal names it as `next_command`. [`factory resume <ticket> --approve`](/reference/resume#mockup-pause-flow-c) approves it. The next action also says how to fix the ticket yourself.

### Asked for with factory refine (FAC-327)

`factory refine` passes `refine`, so every readable ticket is accepted as flow C: a clear one, one at T2, an epic, a chore, a review and a deployed-only bug too. A signal from the table above keeps its own rule. Any other ticket gets the rule `command:refine+tier:<tier>`. Incomplete `risk_tiers` still stop it. After approval, `factory plan` checks the tier, the chore rules and the `epic` label as usual.

### Planning from an approved run (FAC-259)

With an `approved` flow C run, `factory plan` and `factory run` take the newest one and read only its run folder and events:

- The ticket is routed as flow A or E. The numbered list of `refined-acs.md` replaces its acceptance criteria, for routing and in `context/pack.json`. `ticket.json` keeps the ticket as written.
- When neither the ticket nor `refined-acs.md` names a path, the ticket is T1 and the rule ends in `tier:refined`. The tier of the plan's `allowed_paths` is then checked [once the plan exists](/reference/plan-contract#tier-of-the-allowed-paths-fac-268). The files cited in `decisions.md` do not count: they are evidence, not the files the change will touch. A ticket that names a T2 path, or a path no list matches, is still refused.
- `context/pack.json` has a `refinement` key, and every planner prompt names `decisions.md`, `refined-acs.md`, the approved PNGs and the accepted answers to open questions.
- The PNGs are not the mockup of the mockup check. Pass `--mockup` for that.
- Text with a slash that has no `.` and matches no `risk_tiers` glob, such as `loading/empty/error` or `and/or`, is not read as a path, in backticks or not. A folder such as `infra/terraform` looks the same, so the plan's `allowed_paths` are then checked too, also when the ticket names other paths. `.github/workflows` matches a T2 glob and is still refused. Without an approved flow C run, slash text is still an unmatched path.

```mermaid
flowchart LR
  H["readHandoff: approved flow C run"] --> R["route() in src/router/route.ts"]
  R -->|"T2 or unmatched path"| X["route_refused, exit 2"]
  R -->|"no path, or slash text dropped"| K["risk_tiers in context/pack.json"]
  R -->|"T0 or T1 path"| P["plan step"]
  K --> P
  P --> V["validatePlan in src/plan/contract.ts"]
  V -->|"pack has risk_tiers and an allowed path reaches T2"| I["sent back once, then plan_invalid"]
  V -->|"valid"| W["awaiting_approval"]
```

The diagram shows where the tier is decided: from the ticket when it names a path, and from the plan when it does not.

Before a run starts, these exit 2: `refinement_not_approved` (an open flow C run), `ticket_changed` (summary, description, acceptance criteria or status differ from what the flow C run read) and `refinement_incomplete` (an approved file is gone). Nothing is written to the ticket.

## Deployed-only bugs (FAC-126)

A flow E ticket that needs a deployed app, or changes in more than one repository, stops as `needs_human` before preflight, so it costs nothing. The router looks for, in this order:

| Signal | Rule |
| --- | --- |
| label `needs-env`, `deployed-only` or `cross-repo` | `deployed-only:label:<label>` |
| phrase `only on staging`, `only in production`, `only when deployed`, `backend repo` or `needs the api change` in the summary, description or criteria | `deployed-only:phrase:<phrase>` |
| URLs of more than one repository on `github.com`, `gitlab.com` or `bitbucket.org`, in the text or the ticket's links | `deployed-only:links:repos` |

A run with [`--evidence`](/reference/cli#factory-plan-ticket) skips this check. The rule replaces the usual `<flow rule>+tier:<tier>`. A ticket of another flow is not checked. The command exits 1 as `route_deployed_only`. The open run holds the ticket until `factory abandon <ticket>` or `factory plan <ticket> --replace`.

## Decision order

This is the order for `factory plan` and `factory run`. With `factory refine`, only step 1 can refuse.

1. Incomplete `risk_tiers`: refused.
2. Classify the flow and the tier. A ticket with the `epic` label is refused here.
3. Flow E with a deployed-only signal and no evidence: `needs_human`.
4. Flow C, by a label, a keyword or a [signal](#flow-c-refinement-fac-254), with no approved flow C run: accepted as flow C, which `factory plan` refuses to build.
5. Empty acceptance criteria (whitespace counts as empty) of any other ticket: `needs_human`, with three questions. This comes before T2 and before the flow refusals.
6. Tier T2: refused.
7. Flow D or G: refused.
8. Flow F: refused. The next action is `factory review <PR>`. That command does not ask the router to accept: it records flow F with rule `command:review` and keeps the tier the ticket gives ([factory review](/reference/cli#factory-review-url)).
9. Flow H at T1: refused with `H runs only at T0.`
10. Flow A or E at T0 or T1, or flow H at T0: accepted.

An H-3 signal on a flow H ticket is refused with its own reason at step 6.

A `chore` label with a T1 path such as `src/todos.ts` is flow H at T1 with the rule `label:chore+tier:T1`, and the reason is `H runs only at T0.`

A refused run ends as `refused` (exit 2, `route_refused`). A `needs_human` run ends with exit 1 as `route_questions` or `route_deployed_only`. Both write `run_stop` with the next action and create no run folder, no worktree and no worker.

## Derived fields

The `route` event also holds `size` (always `S`), `clarity` (`clear` or `vague`), `ui_involvement` (`ui` for a `.css`, `.scss`, `.html` or `.vue` path) and `contract_need` (`contract` for flow D). `factory status <ticket>` shows the rule and the next action. `report.md` names the rule under `## Route`.
