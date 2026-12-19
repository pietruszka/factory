# Two inspector tab bars

Checked 2026-12-19 on `FAC-210-align-step-conversation`. There is no shared tabs component and no tabs library (`package.json` has no `@radix-ui` or `react-tabs`). Each screen draws its own bar.

## Run page: one sliding mark

`Tabs` in `ui/views/run-detail/header.tsx` (lines 22–56) renders three `NavLink`s: Timeline, Gates & verifiers, Event log. The active link is whichever route matches (`aria-current="page"`).

The accent line is not on the link. A `useLayoutEffect` measures the active link (`offsetLeft`, `offsetWidth`) and a `ResizeObserver` remeasures the row and each link. A single `span.tabMark` is then placed with `translateX` and `width`.

`tabMark` in `ui/views/run-detail/run-detail.css.ts` (lines 137–149) is a 2px accent bar. It transitions `transform` and `width` over `220ms ease-out` only inside `@media (prefers-reduced-motion: no-preference)`. `tabOn` (lines 129–135) only changes the label colour.

That mark replaced a per-tab `box-shadow: inset 0 -2px 0` in `778cbb4` (`feat(FAC-181): slide the run detail tab underline`, 2026-12-13). `test/inspect/run-tabs.test.tsx` checks the route and `aria-current`. It does not check the mark or the transition.

## Step page: a border on the active button

`StepDetail` in `ui/views/step-detail/step-detail.tsx` (lines 74–81) renders two `<button>`s, Overview and Conversation. The choice is `?tab=conversation`; any other value is Overview. The pressed button gets `aria-pressed` and the `tabOn` class.

`tabOn` in `ui/views/step-detail/step-detail.css.ts` (lines 701–707) draws the accent itself: `borderBottom: 2px solid accent` and `marginBottom: -1px` so the border sits on the row rule. There is no `tabMark`, no measurement, and no `transition`. Switching tabs swaps the border from one button to the other.

The FAC-210 restyle matches the run bar's row: height 40px, gap 22px, 14px type, and a 1px bottom rule (`tabs`, lines 692–697). The underline technique is the pre-FAC-181 one (a line painted on the active control), not the sliding mark.

FAC-205 (`e53954b`) introduced these buttons as chips (`padding: 6px 10px`, accent border, gap 8px). FAC-181 had already shipped, and the step bar did not exist yet, so the slide was never applied here. The current restyle copies the run bar's row and leaves the chip-era "style the active control" approach.

The step bar also has two pieces the run bar does not: the event count (`tabCount`) and the log path (`tabMeta`, `marginLeft: auto`). Those are not tabs.

## What this is not

Filter chips are a third control and they do not underline anything. Conversation filters (`step-detail/conversation.tsx`), event-log role chips (`run-detail.css.ts` `logChip`), and run-list filters all use `aria-pressed` plus an accent fill. They are not the pair above.

Frame `12-step-detail-conversation.png` (`design/inspector/README.md`) draws a static Overview · Conversation row. A PNG cannot show the 220ms slide. The slide is a run-page code decision (FAC-181), not a step-mockup rule.

```mermaid
flowchart LR
  route["NavLink route"] --> measure["measure active link"]
  measure --> mark["tabMark translateX + width"]
  mark --> slide["220ms unless reduced motion"]
  query["?tab= button"] --> swap["tabOn border-bottom"]
  swap --> still["no transition"]
```

The run bar moves one shared underline. The step bar restyles the active button, so the accent line appears and disappears instead of sliding.
