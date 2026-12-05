---
name: factory-ui
description: >-
  Change the inspector page under ui/. Use when editing ui/, inspector styles,
  run-list hooks, or the inspector theme.
---

# factory-ui

Follow the Inspector UI section in [AGENTS.md](../../../AGENTS.md). Do not restate the token table.

Relative imports in `ui/` and `test/inspect/**/*.tsx` omit the extension. `src/` and `test/**/*.ts` keep `.js` because `NodeNext` requires the emitted filename.

## New screen

1. Add a React Query hook in `ui/hooks/`. It is the only `fetch` for that request. `queryFn` throws when the response is not ok, then parses the body with zod.
2. Add one route record in `ui/routes.tsx`. The query client stays the one from `ui/query-client.ts`, mounted by `Providers`. `AppWrapper` from `ui/app.tsx` owns the theme class and the nav. A view does not.
3. Add `ui/views/<name>/<name>.tsx` and `<name>.css.ts` beside it. Styles use `vars` from `ui/theme.css.ts`. New token values go in that theme file, copied from `design/inspector/README.md`. Do not add another colour file.
4. Add a test under `test/inspect/`. Hook tests use React Testing Library, `Providers` from `ui/routes.tsx`, and the MSW server from `test/support/msw.ts`. Render tests go through `routes`. The jsdom URL must use a port Node fetch accepts (not a blocked port such as 9).
