---
name: factory-test
description: >-
  Write or change factory Vitest tests, fixtures, fakes, L3 pipeline tests, or
  test setup. Use when editing test/, adding contract cases, or fixing isolation
  failures (home, network, real CLI).
---

# factory-test

How tests stay isolated. Details: [Testing](../../../docs/reference/testing.md), [Ports](../../../docs/reference/ports.md).

## Isolation rules

- Never touch real `~/.factory`, `~/.factory-private`, or `~/.cache/factory`. Use the temp `HOME` from setup, or `makeTempHome()`.
- Docs and fixtures use `<tmp>`-style placeholders, never a user-home path.
- Network is blocked except localhost. Do not add fetches to remote hosts in tests.
- Do not spawn real `agent`, `cursor-agent`, or `opencode`. Use `test/support/fake-cli.ts` and the scripted fake worker.

## Fakes and time

- Outside systems: recording fakes from `src/ports/` (`createRecordingCodeHost`, `createFakeSpawner`, …). Allow writes explicitly when a test expects them.
- Drive time and ids through injected `Deps`, not real waits or `Date.now`.

## Layout

- Files under `test/`, names end in `.test.ts`. Titles are plain behaviour names.
- `text(id)` from `test/support/text.ts` is the text of that `data-testid`. Pass the full id, as in `text('run-list.card.FE-101.flow')`. Do not wrap it in a helper that hides the path.
- `click(id)` from `test/support/click.ts` clicks that `data-testid`. Pass the full id, as in `click('run-list.filters.flow.A')`. Do not wrap it in a helper that hides the path.
- `see(id)` from `test/support/text.ts` waits for that `data-testid`, then returns its text. Pass the full id, as in `see('run-detail.header.title')`. Do not wrap it in a helper that hides the path.
- Inspector route tests render with `openAt(path)` from `test/support/render-routes.tsx`. It only renders `routes` at `path`. Mocks stay in the test file.
- Pipeline / fake-worker scenarios go in `test/l3/` (120 s budget via `npm run test:l3`).
- Sample install gates are opt-in (`npm run test:sample-gates`), not part of `npm test`.

## After changing tests

- `npm test`. If you touched L3, also `npm run test:l3`.
