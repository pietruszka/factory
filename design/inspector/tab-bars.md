# Shared tab bar

Checked 2026-12-19. The run page and the step page both use `ui/components/tab-bar.tsx`.

`TabBar` measures the active control and paints one `tabMark`. Links are matched with `[aria-current="page"]`. Buttons are matched with `[aria-pressed="true"]`. The mark moves with `translateX` and `width`, over `220ms ease-out` unless `prefers-reduced-motion` is set (`ui/components/tab-bar.css.ts`). `active` is the dependency that remeasures when the selection changes without a resize. A `ResizeObserver` on the row and on each link and button covers a label that changes width, including the conversation count.

The run page (`ui/views/run-detail/header.tsx`) passes the pathname and three `NavLink`s. The step page (`ui/views/step-detail/step-detail.tsx`) passes the tab name, two buttons, and the log path as `trailing`. The event count stays inside the Conversation button (`tabCount` in `step-detail.css.ts`). The log path stays `tabMeta` on that screen.

```mermaid
flowchart LR
  run["header NavLinks"] --> bar["TabBar"]
  step["step-detail buttons"] --> bar
  bar --> mark["tabMark 220ms"]
```

Filter chips are separate. They use a pressed fill and do not use this bar.
