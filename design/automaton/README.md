# Factory automaton poses (FAC-239)

VectorCraft character art for Factory pipeline states. Each pose and each combined 2x2 sheet is stored as `.vectorcraft` (source), `.svg`, and `.png`.

These are design files, not code. They live outside `docs/` on purpose: `docs/` is the VitePress site and these should not be published with it.

Pose PNGs are 840 × 920. Sheet PNGs are 1600 × 900.

## Sheets

| File | Poses (2x2, left to right, top to bottom) |
| --- | --- |
| `automaton-sheet.{vectorcraft,svg,png}` | `idle`, `planning`, `approval`, `passed` |
| `automaton-sheet-2.{vectorcraft,svg,png}` | `write_tests`, `building`, `reviewing`, `breach` |
| `automaton-sheet-3.{vectorcraft,svg,png}` | `budget_cap`, `cleaned`, `draft_pr`, `routing` |

## Poses

| Pose | Pipeline state | What it shows |
| --- | --- | --- |
| `idle` | No active run | Standing, cyan eyes, arms at rest. |
| `planning` | `planning` | Holding a cyan plan schematic. |
| `approval` | `awaiting_approval` | Hand to visor, amber chest light. |
| `passed` | `passed` | Pulling a green success lever. |
| `write_tests` | `write_tests` step | Holding a cyan lock over the plan schematic. |
| `building` | `building` | Holding a glowing cube and a caliper. |
| `reviewing` | `reviewing` | Visor scan over the plan schematic. |
| `breach` | `breach` | Red eyes, stop palm, red warning shield. |
| `budget_cap` | `budget` / cap hit | Sitting on a crate, amber chest light and gauge. |
| `cleaned` | After `factory clean` | Holding a dashed cyan folder outline. |
| `draft_pr` | `opening_pr` / `draft_pr` | Presenting a green branch hologram. |
| `routing` | `routing` | Hand on a cyan left/right switch. |

Each pose has the same three files: `<pose>.vectorcraft`, `<pose>.svg`, `<pose>.png`.

## Loading (FAC-265)

Two-stage Mini Conveyor art for a run in progress. Files live in `loading/` and stay outside `docs/` with the poses.

The still is 1280 × 720: `conveyor-loading.vectorcraft` (source), `conveyor-loading.svg`, `conveyor-loading.png`.

The loop is 30 fps, 120 frames / 4.0 s: `conveyor-loading.anicraft` (source), `conveyor-loading.json` (Lottie), `conveyor-loading.mp4` (H.264 preview), `conveyor-loading-animated.svg` (standalone SMIL SVG).
