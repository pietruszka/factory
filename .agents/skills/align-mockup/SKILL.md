---
name: align-mockup
description: >-
  Align a built factory inspector screen with its Figcraft mockup. See what
  the live page implements, what the frame shows, and what existing data can
  still draw, then loop the browser, Figcraft, and a code change until
  position and colour match. Use when the user says align the mockup, match
  the design, visual diff, compare the frame, or runs /align-mockup.
---

# Align mockup

How a screen is built, styled, and tested is [factory-ui](../factory-ui/SKILL.md). This skill is the compare loop.

## Three lists

Before the first edit, read the screen under `ui/views/` and the hook in `ui/hooks/` that feeds it. Write three lists:

- **Implemented** — present on the live page.
- **Possible** — missing on the page, and a field on that payload, a file the inspect API already returns, or a component already in `ui/` can draw it.
- **Not this pass** — on the frame, and none of those can draw it. A **later** or **Proposed** mark in [design/inspector/README.md](../../../design/inspector/README.md) is this list unless the ticket names it.

Change only **Possible**. Leave **Not this pass** named in the reply.

## Serve

Use a throwaway `FACTORY_HOME` that contains `.factory-dev-home`. Never `~/.factory`.

Prefer `npm run ui:dev` (`http://127.0.0.1:5173`). It proxies `/api` to `FACTORY_INSPECT_PORT`, or `4317`. Point that at the throwaway inspect process.

A page served by `factory inspect` is the last vite build of `ui/`. Rebuild before the next capture.

## Loop

Repeat until position and colour match, or the only gaps are fonts, antialiasing, sample copy the fixture lacks, or **Not this pass**.

Each pass, in this order. Read a tool's schema before calling it.

1. **Browser** (`chrome-devtools`). `list_pages`, then open the screen. `resize_page` to the frame's CSS size. Chrome may clamp that size; trust the size you get. `take_snapshot` and update **Implemented** from it. Open the states the frame cares about (empty, error, the other tab). `take_screenshot` as PNG with `filePath` inside this workspace.
2. **Figcraft** (`figcraft-app`). Frame names and sizes are in `design/inspector/README.md`. Open `design/inspector/inspector.figcraft` only when it is not already open. Leave a dirty document unsaved and unreloaded. `inspect_document` with `outline: true` to find the frame, then `screenshot` that frame. `compare_design` with `image` set to the PNG and `id` set to the frame. When it returns `viewport`, resize, capture again, and compare again before treating the diff as real. An empty layer list is not a pixel match. Fix position and colour. Leave font raster and antialiasing. An edge-case sketch under `design/inspector/edge-cases/` is a PNG, not a frame: compare by eye.
3. **Build** the next **Possible** gap. One gap. The inspector stays read-only. Mockup-derived CSS lengths are whole pixels or whole percents. Round to the nearest integer. If a table's column percents no longer sum to 100, give the leftover 1 to the column with the largest remainder.

If `compare_design` cannot read the PNG, write it somewhere both tools can read. Delete it when you stop. Do not commit it.

## Report

Say what matched, what you left, and the viewport you compared.
