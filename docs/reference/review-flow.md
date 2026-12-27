---
title: Review flow (FAC-131)
description: factory review drafts review.md from a pull request, copies it to the clipboard and posts nothing.
---

# Review flow (FAC-131)

`factory review <url>` reviews a teammate's pull request and leaves a draft. You post it yourself. The steps and refusals are on [factory review](/reference/cli#factory-review-url).

```mermaid
flowchart LR
  I["src/run/review-intake.ts<br/>routing"] --> G["gating<br/>src/gates/suite.ts runEvery"]
  G --> R["reviewing<br/>review-1"]
  R --> F["src/review/filter.ts<br/>filter-1"]
  F --> D["src/run/review-draft.ts<br/>drafting: review.md"]
  D --> C["Platform.clipboard.write"]
  C --> P["report.md<br/>passed"]
```

The run moves one way, from intake to `passed`, with no fix or revision loop.

## The draft

`runs/<runId>/review.json` (mode 0600) holds the same data for the inspector: `url`, `ticket`, `headSha`, `outcome`, `problems`, `criteria`, `gates` and every finding with its decision.

`runs/<runId>/review.md` (mode 0600) holds:

- The suggested verdict, `approve` or `request changes`, and a line for each reason code overrode the reviewer.
- `## Acceptance criteria`: one line per criterion, `met` or `not met`, with the `file:line` the reviewer named. A line that is not at the head commit is marked, and a criterion without one says `no evidence given`.
- `## Gates`: each configured gate, passed or failed.
- `## Findings`: the kept findings, and the low-confidence ones marked. Dropped findings are only in `report.md`.
- A last line saying the factory drafted it and nothing was posted.

## Clipboard

The file is the output and the clipboard is a convenience. On Linux it needs `wl-copy` or `xclip`. A missing tool or a failed copy is stored as a `review_warning` event, listed under `## Warnings` in `report.md` and printed by the command. The run still ends `passed`.

A run that stops earlier (`budget`, `breach`, `needs_human` and so on) writes no `review.md` and copies nothing.

## Nothing is written to a host

The only calls are `gh pr view` and a read of the ticket. The flow never pushes, opens a pull request, comments, reviews or merges, and every model step is read-only.
