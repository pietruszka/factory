---
title: Flow diagrams
description: Visual FigCraft diagrams and Mermaid equivalents for the factory router and every implemented flow (A, C, E, F, and H).
---

# Flow diagrams

This page shows how the router classifies a ticket and how each implemented flow runs from entry command to end state. Every diagram matches the current code in `src/`: real phase names from `src/event-log/schema.ts`, real step roles, fix-loop limits, and human checkpoints.

The FigCraft source lives in `design/flows/flows.figcraft`. Each section pairs the exported PNG with a compact Mermaid equivalent so the flow stays accessible and diffable in version control.

Flows **D** and **G** are not built yet and are refused by the router; see [Flows planned for later](#flows-planned-for-later). The read-only explorer step is not yet merged on `main` and is not shown here.

---

## Router overview

`route(ticket, riskTiers, { evidence, mockup, refined, refine })` in `src/router/route.ts` is a pure function called once by `factory plan <ticket>` before preflight, run folder creation, or worktree setup. It checks that `risk_tiers` (`T0`, `T1`, `T2`) are configured, classifies the flow (labels first, then keywords, then default `A`) and the highest matching risk tier, and evaluates steps 3–10 in strict order. A refused or `needs_human` decision writes `run_stop` and creates no worktree or worker. A ticket with the `epic` label is refused at step 2. `factory refine` gets flow `C` for every ticket, and `factory review <PR>` bypasses router acceptance and records flow `F` directly.

![Router overview diagram showing ticket input, risk_tiers guard, flow and tier classification, decision order steps 3 through 10, and outcomes](/flows/00-router-overview.png)

```mermaid
flowchart LR
  T["Ticket FE-123"] --> G1["1. risk_tiers non-empty?"]
  G1 -- missing --> R1["refused (exit 2)"]
  G1 -- ok --> CLS["2. Classify flow & tier<br/>src/router/route.ts"]
  CLS -- "label epic" --> R2
  CLS --> D3["3. Flow E deployed-only<br/>without evidence?"]
  D3 -- yes --> NH["needs_human (exit 1)"]
  D3 -- no --> D4["4. Flow C unapproved?"]
  D4 -- yes --> FC["Accept as Flow C<br/>(factory refine)"]
  D4 -- no --> D5["5. Empty ACs?"]
  D5 -- yes --> NH
  D5 -- no --> D6["6-9. T2 / D,G / F / H@T1?"]
  D6 -- yes --> R2["refused (exit 2)"]
  D6 -- no --> OK["10. Accept A/E (T0,T1) or H (T0)<br/>-> planning"]
```

The router evaluates steps 1 to 10 in order and stops on the first match, writing one `route` event before any worktree is created. See [Router](/reference/router) for the full label, keyword, and tier tables.

---

## Flow A — Small clear story

Flow A handles a small, clear story at `T0` or `T1` with testable acceptance criteria across 9 phases (`preflight` through `opening_pr`). The planner writes `plan.md` (four YAML front-matter keys) and pauses in `awaiting_approval` until the owner approves that exact `sha256` or revises it. `factory run` then freezes planned tests, runs the write-scoped builder, gates, pure-code verifiers, and a read-only reviewer (each with a fix loop up to `caps.A.fix_loops`), and opens a draft PR on `factory/FE-123-run_0001` for the owner to merge.

![Flow A diagram showing plan and approval, write-scoped build, gating and verifying with fix loops, independent review with consistency check, and draft PR handoff](/flows/01-flow-a.png)

```mermaid
flowchart LR
  P["preflight -> routing -> planning<br/>step: plan (planner)"] --> A["awaiting_approval<br/>human: approve (sha256) / revise"]
  A -- revise --> P
  A -- approve --> B["building<br/>step: build (builder)"]
  B --> G["gating<br/>fix-1..N <= caps.A.fix_loops"]
  G -- "> limit" --> NH["needs_human (exit 1)"]
  G -- pass --> V["verifying (code)<br/>verify-fix-1..N"]
  V -- "> limit" --> NH
  V -- pass --> R["reviewing<br/>step: review-1 (reviewer) + check"]
  R -- changes_requested --> R
  R -- "> limit" --> NH
  R -- approve --> PR["opening_pr -> passed (exit 0)<br/>human merges draft PR"]
```

Flow A requires an approving `review` event, a `draft_pr` event, and a complete `report.md` before moving to `passed`; the factory never merges the draft PR itself. See [Code gates](/reference/gates), [Verifiers](/reference/verifiers), and [Review](/reference/review).

---

## Flow C — Refinement and mockup approval

Flow C turns any readable ticket into approved local specifications via `factory refine <ticket>`, with zero writes to Jira. After `context` writes `ticket.json` and `context/pack.json`, the read-only `grill-1` step answers what the repo can and writes local markdown files under `runs/run_0001/` (mode `0600`). For UI tickets, `mockup` draws a FigCraft mockup and pauses in `awaiting_mockup_approval` at zero cost until the owner runs `factory resume --approve` (terminal state `approved`) or `--changes` (loops through `changes_requested` for `v2`).

![Flow C diagram showing preflight and routing, context and grill-1, conditional FigCraft mockup, awaiting_mockup_approval with changes_requested loop, and approved handoff to factory plan](/flows/02-flow-c.png)

```mermaid
flowchart LR
  R["preflight -> routing<br/>factory refine FE-123"] -- "risk_tiers missing" --> REF["refused (exit 2)<br/>route_refused"]
  R -- "Flow C" --> CTX["context -> grilling<br/>step: grill-1 (planner)"]
  CTX --> M["mockup<br/>UI: FigCraft v1 · non-UI: skip"]
  M --> W["awaiting_mockup_approval<br/>human: $0 pause"]
  W -- "resume --changes" --> CHG["changes_requested<br/>grill-2 / mockup v2"]
  CHG --> W
  W -- "resume --approve" --> APP["approved (exit 0)<br/>next: factory plan FE-123"]
```

Flow C ends in `approved` rather than `passed`, and its approved local files feed the subsequent `factory plan FE-123` run. See [Flow C refinement](/reference/flow-c).

---

## Flow E — Bug or regression

Flow E adds a 10th phase, `reproducing`, between plan approval and `building`. The plan includes a fifth YAML key, `repro`, naming the new test that must fail on the unchanged base commit. `write_repro` writes that test, code runs `typecheck` and `gates.test_one` up to `1 + caps.E.fix_loops` times (stopping as `cannot_reproduce` if exhausted), and freezes the confirmed failing test before `build` fixes the root cause; `verifying` later runs `repro-green` to prove the frozen test passes before opening a `fix(FE-123): ...` draft PR.

![Flow E diagram showing plan with repro key, reproducing red run and test freeze or cannot_reproduce stop, root-cause build, gating, verifying with repro-green, review, and fix draft PR](/flows/03-flow-e.png)

```mermaid
flowchart LR
  P["preflight -> routing -> planning<br/>plan.md (+ repro key)"] --> A["awaiting_approval<br/>human: approve (sha256)"]
  A --> REP["reproducing<br/>write_repro + red run (test_one)"]
  REP -- "> 1 + fix_loops" --> CR["cannot_reproduce (exit 1)"]
  REP -- "red confirmed" --> FRZ["freeze repro test<br/>-> building (root-cause fix)"]
  FRZ --> G["gating<br/>fix-1..N"]
  G --> V["verifying (+ repro-green)<br/>verify-fix-1..N"]
  V --> R["reviewing<br/>review-1 + review-fix-1..N"]
  R --> PR["opening_pr (fix) -> passed<br/>human merges draft PR"]
```

Freezing the reproduction test as soon as it fails on unchanged code ensures the builder fixes the underlying bug instead of weakening the test. See [Verifiers](/reference/verifiers).

---

## Flow F — Pull request review (read-only)

Flow F reviews a teammate's pull request with `factory review <PR-URL>` as a one-way, 5-phase pipeline with no plan, no approval pause, and no fix loop. `review-intake` checks out the PR head in a worktree and runs every configured gate (`GateSuite.runEvery`) without stopping on failure. Two read-only model steps (`review-1` and `filter-1`) produce `runs/run_0001/review.json` and `review.md` (copied to the clipboard when available), and the owner posts any comments on GitHub manually.

![Flow F diagram showing review-intake, read-only GateSuite.runEvery, review-1 and filter-1 steps, review-draft and clipboard copy, and owner manually posting review](/flows/04-flow-f.png)

```mermaid
flowchart LR
  I["preflight -> routing<br/>src/run/review-intake.ts"] -- invalid --> REF["refused (exit 2)"]
  I -- ok --> G["gating<br/>GateSuite.runEvery (record all)"]
  G --> R["reviewing<br/>review-1 (reviewer) -> filter-1 (filter)"]
  R --> D["drafting<br/>review.json + review.md + clipboard"]
  D --> P["passed (exit 0)<br/>human posts comments manually"]
```

Every model step in Flow F is read-only and nothing is ever posted to GitHub or Jira. See [Review flow](/reference/review-flow).

---

## Flow H — T0 chore

Flow H handles small `T0` chores — a patch or minor dev-dependency bump or a lint autofix — across the same 9 phases as Flow A, with stricter routing and chore-specific verification. The router scans for H-3 risky-change signals (major bump, runtime dependency, or new package → `T2` → refused) and refuses `T1` paths (`H runs only at T0.`). Because existing tests are the spec, Flow H skips `frozen_tests`, warns if no `build` gate is configured, runs the lockfile verifier (`src/verify/lockfile.ts`), and opens a `chore(FE-123): ...` draft PR.

![Flow H diagram showing H-3 and T0 routing guard, chore plan and approval, build without frozen tests, gating, verifying with lockfile check, review, and chore draft PR](/flows/05-flow-h.png)

```mermaid
flowchart LR
  R["preflight -> routing<br/>H-3 scan + T0 check"] -- "T1 or T2" --> REF["refused (exit 2)"]
  R -- "T0" --> P["planning (chore) -> awaiting_approval<br/>human: approve (sha256)"]
  P --> B["building<br/>skips frozen_tests"]
  B --> G["gating<br/>fix-1..N <= caps.H.fix_loops"]
  G --> V["verifying (+ lockfile.ts)<br/>verify-fix-1..N"]
  V --> REV["reviewing<br/>review-1 + review-fix-1..N"]
  REV --> PR["opening_pr (chore) -> passed<br/>human merges draft PR"]
```

Any live phase in Flows A, C, E, F, or H can also stop on `budget`, `timeout`, `cost_missing`, `breach`, `config_drift`, `killed`, or `interrupted` (`STOP_STATUSES` in `src/event-log/schema.ts`). See [Caps and cost](/reference/caps) and [Run state](/reference/run-state).

The same phases and steps are plain data in `src/event-log/flow-definition.ts`. The inspector reads them, see `flow_state` in [Inspector](/reference/inspect).

---

## Flows planned for later

These flows are recognised by the router and refused at step 7 (no diagram yet):

| Flow | Planned role | Current router behaviour |
| --- | --- | --- |
| **D** | API contract with a backend (always `T2`) | Refused (`Later`) |
| **G** | Spike or prototype | Refused (`Later`) |
