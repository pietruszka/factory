# Factory flow diagrams

FigCraft source and exported PNGs for the flow diagrams shown on the [Flow diagrams](../../docs/reference/flows.md) documentation page.

## Source file

- `design/flows/flows.figcraft` — single-page FigCraft document containing 6 frames, one per diagram.

## Frames

| Frame | Exported PNG | Size (1x) | Covers |
| --- | --- | --- | --- |
| `00 Router overview` | `docs/public/flows/00-router-overview.png` | 1440 × 880 | `src/router/route.ts` classification and decision order (steps 1–10) |
| `01 Flow A · Small clear story` | `docs/public/flows/01-flow-a.png` | 1440 × 920 | 9-phase T0/T1 story flow from `factory plan` to draft PR |
| `02 Flow C · Refinement & mockup approval` | `docs/public/flows/02-flow-c.png` | 1440 × 820 | `factory refine` grilling, FigCraft mockup, pause/revision loop, and `approved` handoff |
| `03 Flow E · Bug or regression` | `docs/public/flows/03-flow-e.png` | 1440 × 940 | 10-phase bug flow with `reproducing` (`write_repro` + red run + freeze) and `repro-green` |
| `04 Flow F · PR review (read-only)` | `docs/public/flows/04-flow-f.png` | 1440 × 760 | 5-phase one-way `factory review` (`review-1`, `filter-1`, `review.md`, clipboard) |
| `05 Flow H · T0 chore` | `docs/public/flows/05-flow-h.png` | 1440 × 900 | 9-phase T0-only chore flow with H-3 guard, no frozen tests, and lockfile verifier |

PNGs are exported at `2x` scale for sharp rendering on high-DPI displays.

## Visual conventions

- Dark theme tokens, typography (JetBrains Mono and Inter), and status colours match [design/inspector/README.md](../inspector/README.md).
- Consistent legend across every frame: **Step** (cyan), **Gate / Code** (violet), **Human** (amber), **End state** (green / amber / red), and **Fix / revision loop** (dashed amber arrow).
- Frames carry no proposal banners or annotation notes and use sanitised placeholders (`FE-123`, `example-frontend`, `run_0001`).
- Every edit must pass `.agents/skills/figcraft-mockup-overlap-check/SKILL.md` with zero overlaps before committing.
