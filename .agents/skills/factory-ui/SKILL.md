---
name: factory-ui
description: >-
  Change the inspector page under ui/. Use when editing ui/, inspector styles,
  run-list hooks, or the inspector theme.
---

# factory-ui

Follow the Inspector UI section in [AGENTS.md](../../../AGENTS.md). Do not restate the token table.

Relative imports in `ui/` and `test/inspect/**/*.tsx` omit the extension. `src/` and `test/**/*.ts` keep `.js` because `NodeNext` requires the emitted filename.

## Reuse first

Follow "Reuse first" in the Inspector UI section of [AGENTS.md](../../../AGENTS.md). Its table names every shared component. A new component gets a row there.

`test/inspect/view-reuse.test.ts` fails when a view stylesheet rebuilds the `Panel` box. Use `Panel`. Add to its exceptions only for a box `Panel` cannot be.

## New screen

1. Add a React Query hook in `ui/hooks/`. `queryFn` calls `request` from `ui/hooks/request.ts` with a zod schema. It throws when the response is not ok or the body does not parse. Build a run URL with `runUrl`. To poll, use `usePollInterval` and spread `POLL_OPTIONS`. Name the result after the hook, without `use`: `const runList = useRunList()`. Do not destructure `data`.
2. Add one route record in `ui/routes.tsx`. The query client stays the one from `ui/query-client.ts`, mounted by `Providers`. `AppWrapper` from `ui/app.tsx` owns the theme class and the nav. A view does not.
3. Add `ui/views/<name>/<name>.tsx` and `<name>.css.ts` beside it. Styles use `vars` from `ui/theme.css.ts`. New token values go in that theme file, copied from `design/inspector/README.md`. Do not add another colour file.
4. Add a test under `test/inspect/`. Hook tests use React Testing Library, `Providers` from `ui/routes.tsx`, and the MSW server from `test/support/msw.ts`. Render tests go through `routes`. The jsdom URL must use a port Node fetch accepts (not a blocked port such as 9).

## Composition

The route mounts one screen, `ui/views/<name>/<name>.tsx`. A block a person can name (the run list tiles, the filters, one card) is a file beside it. The screen passes data and callbacks in. A piece does not call `fetch` or React Query. Leave a one-element block in the screen. "Reuse first" says when a piece moves out of its screen.

## Test ids

`data-testid` is `<screen>.<block>.<instance>`. The instance is a domain id (ticket, flow letter, chip id), not the visible label and not the index.

- `run-list.tiles.active`, `run-list.tiles.need-you`, `run-list.tiles.week`
- `run-list.filters.flow.A`, `run-list.filters.flow.all`, `run-list.filters.status.stopped`, `run-list.filters.search`
- `run-list.card.FE-101` and a field on it: `title`, `status`, `flow`, `cost`, `cost-label`, `duration`, `tokens`, `repo`, `tier`, `summary`, `meta`, `fix-loops`, `subline`, `lane.router`
- `run-list.tiles.active.count`, `run-list.tiles.active.sub`, `run-list.tiles.need-you.count`, `run-list.tiles.need-you.sub`, `run-list.tiles.week.heading`, `run-list.tiles.week.cost`, `run-list.tiles.week.cost-label`
- `run-list.footer.line`, `run-list.footer.note`
- Shell controls use `app`: `app.nav.runs`, `app.theme`

A card id is the ticket, otherwise `run_id`, otherwise `last_event_at`. The React key prefers `run_id`. A lane keeps `data-state` and is `run-list.card.<id>.lane.<name>`.

A field a test reads has its own id. Assert it with `text('run-list.card.FE-101.flow')` from `test/support/text.ts` and `toBe`, not `toContain` on an ancestor. Pass the full id. Wait for one with `see('run-detail.header.title')` from the same module. Pass the full id. Click a control with `click('app.theme')` from `test/support/click.ts`. Pass the full id. A missing field is `queryByTestId` returning null. Tests use `getByTestId`, `findByTestId`, and `queryByTestId` for these nodes. A role query is for a control that must be absent, because that control has no id. Do not add an id to every node. Do not add a test whose only assertion is that a node exists.
