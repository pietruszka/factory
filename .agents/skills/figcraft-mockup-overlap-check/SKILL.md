---
name: figcraft-mockup-overlap-check
description: >-
  Prevent fixed-coordinate text and sibling overlaps when editing FigCraft
  (.figcraft) mockups and re-exporting PNGs. Use when editing
  design/inspector/inspector.figcraft or any .figcraft mockup, re-exporting
  PNGs or .fig files, or reviewing a mockup PR.
---

# FigCraft mockup overlap check

Matching a live inspector screen to a frame is [align-mockup](../align-mockup/SKILL.md). Frame names and PNG files are in [design/inspector/README.md](../../../design/inspector/README.md). This skill is the overlap pass after a mockup edit.

## Why overlaps happen

`.figcraft` frames place nodes at fixed coordinates. They do not reflow neighbors. In `document.json` that position is `transform` (`x` is index 4, `y` is index 5); a missing `transform` is `0,0`. Width and height sit on the node. Resizing text (KPI figures 22px→28px), switching font family (proportional→monospace on chips or sublines), adding a status dot or icon to a badge, or shifting a subline vertically leaves neighboring elements at their old coordinates and causes collisions.

## Before pushing or reporting a mockup PR

1. When a node's font size, font family, text length, badge dot or icon, or vertical offset changes, inspect and shift neighbors on the same row and directly below. Typical neighbors: inline labels next to KPI figures, progress bars below sublines, sibling filter chips in a row, text after badges. Keep a clean gap and keep content inside the container.
2. Run a bounding-box overlap check over `document.json` inside the `.figcraft` zip for every modified frame. Flag sibling text, badge, chip, or bar collisions on the same row or tile. Parent and child boxes that contain each other are expected; sibling boxes that intersect are not.
3. Visually inspect zoomed crops of every modified region in the re-exported PNGs. Catch antialiasing or raster collisions, clipping, and bar-through-text overlaps.
4. After every overlap is fixed, re-export the affected PNGs, and `.fig` when that file is maintained beside the `.figcraft`.

Do not push or report the mockup PR until those four steps are clean.
