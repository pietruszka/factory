---
title: Router (FAC-70)
description: How factory plan classifies a ticket into a flow and a tier, which rule it records, what each flow refuses, and the order of the decisions.
---

# Router

`route(ticket, riskTiers, hasEvidence)` in `src/router/route.ts` is a pure function: no I/O, no git, no model call. `factory plan` calls it once after the ticket is read and before any preflight, run folder or worktree. It records the flow and tier on the run and writes one `route` event (flow, tier, size, clarity, `ui_involvement`, `contract_need`, rule, decision, reason, next, paths). See [factory plan](/reference/cli#factory-plan-ticket).

The Developer confirms the route by approving the plan. There is no separate confirmation step.

## Tier of a path

Paths come from the summary, description and acceptance criteria: backtick spans first, then bare words. Labels are not paths. Absolute paths, `..` segments, URLs and anything with `\`, `:` or `@` are dropped. Nothing checks that a path exists.

Each path is checked against the `risk_tiers` lists of the repo config: T2 globs, then T1, then T0. Lists can overlap. The highest tier wins: T2 > T1 > T0. For example `src/readme.md` matches `**/*.md` (T0) and `src/**` (T1), so it is T1. Several paths take the highest tier.

A path that no list matches is T2. A ticket with no extracted path is T2. The rule then ends in `tier:unmatched`. Flow H has its own [tier rule](#flow-h-chores-fac-242).

`risk_tiers` is required: `T0`, `T1` and `T2` must each be a non-empty list. Otherwise the run is refused as `risk_tiers_missing` before labels or paths are read. Extra keys are ignored. Run `factory init` to write the starter lists.

The next action is: Run `factory init` from the work-repo checkout to write starter risk_tiers.

## Flow

Labels first (trimmed, lower-case, array order, the first known one wins), then keywords, then flow A. The rule is `<flow rule>+tier:<T0, T1, T2 or unmatched>`.

| Label | Flow | Flow rule |
| --- | --- | --- |
| `flow-a` | A | `label:flow-a` |
| `flow-b` | B | `label:flow-b` |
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
| `epic` | B | `label:epic` |

Keywords are case-insensitive phrases with a non-alphanumeric boundary. Table order is priority, not the order in the text.

| Phrase | Flow | Flow rule |
| --- | --- | --- |
| `large story` | B | `keyword:large story` |
| `parallel worktrees` | B | `keyword:parallel worktrees` |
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

## Deployed-only bugs (FAC-126)

A flow E ticket that needs a deployed app, or changes in more than one repository, stops as `needs_human` before preflight, so it costs nothing. The router looks for, in this order:

| Signal | Rule |
| --- | --- |
| label `needs-env`, `deployed-only` or `cross-repo` | `deployed-only:label:<label>` |
| phrase `only on staging`, `only in production`, `only when deployed`, `backend repo` or `needs the api change` in the summary, description or criteria | `deployed-only:phrase:<phrase>` |
| URLs of more than one repository on `github.com`, `gitlab.com` or `bitbucket.org`, in the text or the ticket's links | `deployed-only:links:repos` |

A run with [`--evidence`](/reference/cli#factory-plan-ticket) skips this check. The rule replaces the usual `<flow rule>+tier:<tier>`. A ticket of another flow is not checked. The command exits 1 as `route_deployed_only`. The open run holds the ticket until `factory abandon <ticket>` or `factory plan <ticket> --replace`.

## Decision order

1. Incomplete `risk_tiers`: refused.
2. Classify the flow and the tier.
3. Flow E with a deployed-only signal and no evidence: `needs_human`.
4. Empty acceptance criteria (whitespace counts as empty): `needs_human`, with three questions. This comes before T2 and before the flow refusals.
5. Tier T2: refused.
6. Flow B, C, D or G: refused.
7. Flow F: refused. The next action is `factory review <PR>`. That command does not ask the router to accept: it records flow F with rule `command:review` and keeps the tier the ticket gives ([factory review](/reference/cli#factory-review-url)).
8. Flow H at T1: refused with `H runs only at T0.`
9. Flow A or E at T0 or T1, or flow H at T0: accepted.

An H-3 signal on a flow H ticket is refused with its own reason at step 5.

A `chore` label with a T1 path such as `src/todos.ts` is flow H at T1 with the rule `label:chore+tier:T1`, and the reason is `H runs only at T0.`

A refused run ends as `refused` (exit 2, `route_refused`). A `needs_human` run ends with exit 1 as `route_questions` or `route_deployed_only`. Both write `run_stop` with the next action and create no run folder, no worktree and no worker.

## Derived fields

The `route` event also holds `size` (always `S`), `clarity` (`clear` or `vague`), `ui_involvement` (`ui` for a `.css`, `.scss`, `.html` or `.vue` path) and `contract_need` (`contract` for flow D). `factory status <ticket>` shows the rule and the next action. `report.md` names the rule under `## Route`.
