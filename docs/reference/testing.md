---
title: Testing
description: How tests stay isolated (temp homes, network guard, no real CLI) and the L3 time budget.
---

# Testing

Tests run with Vitest 5.1.2. Every test file sits under `test/` and ends in `.test.ts`, except `test/inspect/run-list.test.tsx`, which renders the run list through the route table, and `test/inspect/use-run-list.test.tsx`, which renders the list hook with React Testing Library and MSW. Inspector hook tests import the MSW server from `test/support/msw.ts`. `text(id)` from `test/support/text.ts` is the text of a `data-testid`; the argument is the full id. `click(id)` from `test/support/click.ts` clicks that `data-testid`; the argument is the full id. `see(id)` from `test/support/text.ts` waits for that `data-testid` and returns its text; the argument is the full id. `openAt(path)` from `test/support/render-routes.tsx` renders `routes` at `path` and does not install mocks. `DEFAULT_SERVER` from `test/support/msw.ts`, and `runDetailBody` and `EMPTY_TOTALS` from `test/support/inspect-fixtures.ts`, are the shared inspector fixtures. `vitest.config.ts` loads the vanilla-extract plugin so those files can import `ui/`. Test titles are plain behaviour names, grouped with `describe` blocks. `npm test` uses the `forks` pool with at most two workers (`pool: 'forks'` and `maxWorkers: 2` in `vitest.config.ts`). Vitest 5 has no min-forks option; `maxWorkers` is the cap. A unit test asserts those values through the resolved Vitest config.

## Temp homes

Tests never touch the real `~/.factory`, `~/.factory-private` or `~/.cache/factory`. A global hook in `test/setup/real-home.ts` gives every test a fresh temp folder as `HOME` (and `USERPROFILE`) and restores and removes it afterwards. Tests that need a specific layout build it with `makeTempHome()` from `test/support/temp-home.ts`.

`test/setup/real-home.ts` records the real home once, before the per-test override. `resolveFactoryPaths` fails with `real_home_in_test` when a test resolves paths that point into the real home's factory folders, through `HOME`, `FACTORY_HOME` or a symlink.

Docs and fixtures use `<tmp>`-style placeholders, never a user-home path. A repo scan fails on any such path in `src/`, `test/` or `docs/`.

## Network guard

`test/setup/network-block.ts` runs before every test file (`setupFiles` in `vitest.config.ts`). It throws "Network access blocked in tests." for any host other than `localhost`, `127.0.0.1` and `::1`. It covers `fetch`, `net`, `tls`, `http`, `https`, `http2` (through `net` and `tls`), UDP (`dgram` `connect` and `send`) and DNS lookups. The DNS guard lets the wildcard bind addresses `0.0.0.0` and `::` through `dns.lookup` only, because Node resolves them when a UDP socket binds implicitly; the destination checks still refuse non-local hosts.

## No real CLI

A static test scans `test/` and fails when a file starts `agent`, `cursor-agent` or `opencode` with `spawn`, `exec` or `fork`. The only place that may stand in for those CLIs is `test/support/fake-cli.ts`.

The scripted fake worker for pipeline tests is described in [Worker runtime](/reference/worker-runtime#fake-worker).

Tests use the recording fakes for outside systems, and a second static scan keeps the rest of `src/` from calling `gh`, `acli`, `security`, `pbcopy` or `pbpaste`. The gh code host is exercised with an injected runner, the same way as the acli ticket source, so `npm test` does not start `gh`. See [Ports](/reference/ports).

## L3 tests and their budget

Pipeline tests that drive the factory with the fake worker live in `test/l3/`: `contract.test.ts`, `exit-scenarios.test.ts` and `stop-limits.test.ts`. `npm test` runs them with everything else; `npm run test:l3` runs only that folder and checks its time.

| Command | Runs |
| --- | --- |
| `npm test` | All tests, including `test/l3/`. Worktrees under `.claude/` are skipped |
| `npm run test:l3` | Only `test/l3/`, on three workers (`vitest run test/l3/ --maxWorkers=3 --testTimeout=15000`) |

`test:l3` uses three workers because the macOS CI runner has three cores; `npm test` stays at two. Most of the L3 time is spent starting git, so `makeWorkRepo()` in `test/support/work-repo.ts` builds each work repo once per test file and copies it for every test. Git in the factory and in the helpers runs with `LC_ALL=C`, because on macOS a git start with no locale set is about a third slower. One test may take up to 15 s here, not the 5 s of `npm test`, because a slow macOS runner needs about 5 s for the longest ones.

CI runs `npm test -- --exclude 'test/l3/**'` and then `npm run test:l3`, so each L3 test runs once per system.

`test:l3` prints the time it took, for example `L3 took 12 s`. The budget is 180 s: on breach it prints `L3 took 181 s, budget 180 s` and exits 1. When `test/l3/` has no `*.test.ts` file, it prints `test/l3/ has no test files` and exits 1 without starting vitest.

## The to-do sample and the network

Default tests never run `npm ci` or `npm install` in the to-do sample, and need no network. `npm test` and `npm run test:l3` unpack the checked-in zip, check the manifest, config and refusals, and read `package.json` and the lockfile from git without installing. Installing the sample and running its lint, typecheck and unit tests is the opt-in `npm run test:sample-gates`; it is not part of `npm test` or `test:l3`, and the 180 s L3 budget is unchanged. See [Sandbox](/reference/sandbox). `npm run test:inspect-browser` is also opt-in: it builds the inspector page and opens it in system Chrome. It is not part of `npm test` or `check`.
