---
title: npm scripts
description: The only npm scripts in the factory repository.
---

# npm scripts

`package.json` defines these scripts. There is no `start` script.

| Script | Command | Purpose |
| --- | --- | --- |
| `typecheck` | `tsc --noEmit && tsc --noEmit -p ui/tsconfig.json` | Strict TypeScript check of `src/`, `test/` and `scripts/`, then of `ui/` and the run-list test |
| `build` | `tsc -p tsconfig.build.json`, then `vite build --config ui/vite.config.ts` | Compiles `src/` to `dist/` (git-ignored); `dist/src/cli/main.js` is the `factory` bin. Then writes the inspector page to `inspector-ui/`. Extra arguments go to `tsc` |
| `build:watch` | `tsc -p tsconfig.build.json --watch` | Leaves `tsc` running and recompiles `src/` when it changes. It does not rebuild the inspector page |
| `ui:dev` | `vite --config ui/vite.config.ts` | Vite dev server for `ui/` with reload. Proxies `/api` to `factory inspect` on `127.0.0.1`. The port is `FACTORY_INSPECT_PORT`, or `4317` when that is unset or empty. Not part of `check` |
| `lint` | `oxlint -c oxlint.config.ts src test scripts ui && knip` | Oxlint over `src/`, `test/`, `scripts/` and `ui/` (type-aware on `src/` only), then knip for unused exports and dependencies. See [Lint](/reference/lint) |
| `test` | `vitest run` | All tests |
| `test:l3` | `tsx scripts/run-layer.ts` | Only the `test/l3/` folder, with the time printed and a 180 s budget |
| `test:sample-gates` | `tsx scripts/sample-gates.ts` | Opt-in, needs network: installs the to-do sample in a temp folder and runs its gates. Not part of `test` or `test:l3`. See [Sandbox](/reference/sandbox) |
| `test:inspect-browser` | `vite build --config ui/vite.config.ts && vitest run --config vitest.browser.config.ts` | Opt-in. Builds the inspector page and opens it in system Chrome. Not part of `test`, `test:l3` or `check` |
| `check` | `typecheck && lint && test && test:l3 && build && docs:build` | All quality gates in order; stops at the first failure |
| `sandbox:pack` | `tsx scripts/pack-todo-sandbox.ts` | Dev only: rebuilds the to-do sample zip and manifest from `scripts/sandbox/todo-app/`. See [Sandbox](/reference/sandbox) |
| `ticket:live` | `tsx scripts/live-ticket.ts` | Opt-in, needs `FACTORY_LIVE=1`, `FACTORY_LIVE_TICKET` and a signed-in `acli`: reads one ticket twice. Not part of `test`, `test:l3` or `check` |
| `m2:exit` | `tsx scripts/live-m2-exit.ts` | Opt-in, needs `FACTORY_LIVE=1` and a throwaway home whose roles are all `grok-4.7` with a numeric rate. Not part of `test`, `test:l3` or `check`. See [M2 exit report](/reference/m2-exit-report) |
| `m3:exit` | `tsx scripts/live-m3-exit.ts` | Opt-in, needs `FACTORY_LIVE=1`, a throwaway home with a rate for every role's model, and `FACTORY_LIVE_ORIGIN`. Not part of `test`, `test:l3` or `check`. See [`m3:exit`](#m3-exit) |
| `skill:install` | `tsx scripts/install-skill.ts` | Copies the front-door skill to `<home>/.agents/skills/factory/SKILL.md`, or to the absolute folder given after `--`. Not part of `check`. See [The factory command](/reference/cli) |
| `probe` | `tsx src/probe/probe.ts` | Live CLI probe (needs `FACTORY_LIVE`) |
| `preflight` | `tsx src/preflight/models.ts` | Model preflight |
| `docs:dev` | `vitepress dev docs` | Local dev server with reload |
| `docs:build` | `vitepress build docs` | Production static build |
| `docs:preview` | `vitepress preview docs` | Serve the production build locally |
| `icons` | `node scripts/render-icons.mjs` | Rasterize `docs/public/favicon.svg` into the committed PNGs under `docs/public/icons/`. Needs Chrome (`CHROME_PATH` when it is not on the default path). Not part of `check` |

Run them with npm from the repository root:

```sh
npm run check
npm run typecheck
npm run lint
npm test
npm run test:l3
npm run build
npm run build:watch
npm run ui:dev
npm run docs:build
```

## `check`

Runs the gates in order: `typecheck`, `lint`, `test`, `test:l3`, `build`, `docs:build`. It stops at the first failure and exits with that gate's exit code. When every gate passes it exits 0. CI runs the same gates (with `test/l3/` left out of `test`, because `test:l3` runs it, and without `docs:build`, which stays on the docs workflow) on `ubuntu-latest` and `macos-latest` for every pull request and every push to `main`.

## `build`

Compiles `src/` with `tsconfig.build.json` into `dist/`, then runs `vite build --config ui/vite.config.ts` into `inspector-ui/`. `package.json` points `bin.factory` at `dist/src/cli/main.js`, so after a build `npm link` (run once, by hand) installs the `factory` command. Pass `-- --outDir <dir>` to compile the CLI somewhere else. The inspector page still writes `inspector-ui/`. `dist/` and `inspector-ui/` are ignored by git. How `npm link` ships `inspector-ui/` is still to be verified. See [The factory command](/reference/cli) and [factory inspect](/reference/inspect).

## `build:watch`

Runs `tsc -p tsconfig.build.json --watch`, so edits under `src/` recompile into `dist/` without another manual build. It does not rebuild `inspector-ui/`. Leave it running while you exercise the linked `factory` command. Page edits use [`ui:dev`](#ui-dev). Restart `factory inspect` after a server change.

## `ui:dev`

Starts the Vite dev server for `ui/`. An edit under `ui/` updates the open page. It does not write `inspector-ui/` and it does not start `factory inspect`.

`/api` is proxied to `http://127.0.0.1:<port>`. `<port>` is `FACTORY_INSPECT_PORT` when that variable is non-empty, otherwise `4317`. `factory inspect` does not read the variable. Set `inspector.port` in the global config to the same port, run `factory inspect`, then run `npm run ui:dev` and open the URL it prints. The dev server binds `127.0.0.1`. The default port is `5173`. If that port is taken, Vite picks another and prints it.

`npm run build` is unchanged: it still writes `inspector-ui/`, and `factory inspect` still serves that directory. `build:watch` still only recompiles `src/`. Restart `factory inspect` after a server change. See [factory inspect](/reference/inspect#dev-server).

## `lint`

Runs `oxlint -c oxlint.config.ts src test scripts ui`, then knip. On `src/` Oxlint is type-aware through `oxlint-tsgolint`, and two project rules apply: outside `src/platform/deps.ts`, clock and randomness calls are errors ("use Deps (P-14)"), and string literals that hold a user-home path are errors outside `src/platform/paths.ts` (NFR-33). `test/`, `scripts/` and `ui/` are outside both bans. Formatting is not checked. Knip uses `knip.json` to fail on unused exports and unused dependencies (entries cover the CLI, scripts and tests; `test/support/resume-child.ts` is ignored because it is started as a child process). The rules are listed in [Lint](/reference/lint).

## `test`

Runs every test once with Vitest 5.1.2 on the `forks` pool, capped at two workers. `test/inspect/run-list.browser.test.ts` is excluded. Temp homes, the network guard and the L3 folder are described in [Testing](/reference/testing).

## `test:l3`

Runs `scripts/run-layer.ts`, which starts `vitest run test/l3/ --maxWorkers=3 --testTimeout=15000`, prints `L3 took N s` and exits non-zero when vitest fails or the run is over its budget. The budget is 180 s, printed as `L3 took 181 s, budget 180 s` on breach. When `test/l3/` has no `*.test.ts` file, it prints `test/l3/ has no test files` and exits 1 without starting vitest. See [Testing](/reference/testing#l3-tests-and-their-budget).

## `ticket:live`

Reads one real Jira ticket twice through `acli` and prints whether the two reads match, plus the ticket key, status, summary and the lengths of the description and criteria (never their text). It needs `FACTORY_LIVE=1` and `FACTORY_LIVE_TICKET=<one Jira key>`; without them it stops before starting anything. A `FACTORY_LIVE_TICKET` that is not a Jira key is `ticket_invalid` before `acli` starts. It writes no file and does not touch a factory home. Exit 0 when the reads match, 1 when they differ. `npm test` and `npm run check` do not run it.

Run only with Piotr's approval.

## `m2:exit`

Runs flow A three times and stops when the dollar budget is reached. It needs `FACTORY_LIVE=1`. Start it from the sandbox checkout, a clone of the sandbox origin. Before any command it refuses unless the throwaway home has planner, builder and reviewer on `cursor-agent` / `grok-4.7` / `grok`, visionJudge on `cli: null` / `grok-4.7` / `grok`, and a finite numeric `rate_table` entry for `grok-4.7` (`inputPer1M`, `outputPer1M`, `cacheReadPer1M`, `cacheWritePer1M`; zero is allowed). The default budget is 15 dollars. `FACTORY_LIVE_BUDGET` overrides it. `FACTORY_LIVE_TICKET` is one Jira key. The checkout must already have an origin; the script refuses before `factory plan` when the ticket or the origin is missing.

Each pass has its own subhome, `run-1`, `run-2` and `run-3`, under the throwaway home. A subhome contains:

- `.factory-dev-home`
- a byte copy of the parent `config.yaml`
- `repos/todo-app.yaml`, copied from the parent, with `match.path` rewritten to this pass's checkout when the parent file has one
- `cache/sandbox/todo-app`, a clone of the checkout the script was started from, with `origin` set to that checkout's origin URL

`factory plan`, `factory dev-approve` and `factory run` run in that checkout with `FACTORY_HOME` set to the subhome. `factory run` pushes `factory/<ticket>-<run id>` to that origin URL. The copied gates, `base_branch` and `install` are used as they stand. `factory dev-approve` approves that run when `FACTORY_LIVE=1`, which this script already requires and passes to the child. Without that exact value it still refuses a run whose worker is not the fake worker. `npm test`, `npm run test:l3` and `npm run check` do not run it. The 2026-12-08 live pass is recorded on [M2 exit report (FAC-81)](/reference/m2-exit-report). The OpenCode smoke (M2-13) was not run and is deferred. See [M2 exit report (FAC-81)](/reference/m2-exit-report).

Do not run it without the owner's approval.

## `m3:exit`

Runs the `todo-v1` bug task (flow E) three times, then the review task (flow F) three times, grades each pass in code and prints the [M3 exit report](/reference/m3-exit-report) as Markdown. It exits 0 only when all six pass.

Before any process starts it refuses unless `FACTORY_LIVE=1` is set and the throwaway home's `rate_table` has the four finite numeric rates for the planner, builder, reviewer and filter models. `FACTORY_LIVE_ORIGIN` is the URL of a private sandbox repo on GitHub. One `git ls-remote` then checks that its `main` is the sample's `main`, the `todo-v2` commit in the manifest, and the script refuses any other repo. Flow E pushes `factory/TODO-1-<run id>` there and opens a draft pull request against that `main`. No ticket variable is needed: `TODO-1` and `TODO-2` come from the sample.

```mermaid
flowchart LR
  live["scripts/live-m3-exit.ts liveM3Exit"] --> pass["runM3Pass, home e-1 to f-3"]
  pass --> init["factory dev-init --sample todo-v1"]
  init --> E["flow E: plan, dev-approve, run TODO-1"]
  init --> F["flow F: review pull/1"]
  E --> hidden["hidden test in the worktree"]
  F --> defects["planted-defects.json, gh and acli calls"]
  hidden --> grade["src/cost/m3-exit-report.ts gradeM3Pass"]
  defects --> grade
  grade --> report["renderM3ExitReport"]
```

Each pass gets its own home under the throwaway home, and the private files are read only after its run ended.

- **Budget.** 24 dollars by default, the six caps together. `FACTORY_LIVE_BUDGET` overrides it. The budget is checked after each pass, so one pass can go over it by up to its own cap. The report is printed even when the budget stops the rest.
- **A failed pass** stops its own flow, because three of three is already lost. The other flow still runs.
- **Homes.** A pass refuses a home that already exists, so start again with a new throwaway home.
- **Flow F** gets a checkout with no remote, and a `gh` and an `acli` first on `PATH` that only note their arguments and exit 1. Any noted call fails the pass.

Do not run it without the owner's approval.

## `docs:dev`

Starts the VitePress dev server with `docs/` as the project root. The default port is `5173`. If that port is taken, VitePress picks another and prints it.

The site `base` is `/factory/`, so the home page is at `/factory/` on that origin, not at `/`.

Use this while editing. It is not the artifact that GitHub Pages serves.

## `docs:build`

Compiles Markdown and `docs/.vitepress/config.ts` into `docs/.vitepress/dist`.

The command fails when an internal link does not match a page. External links, including links to GitHub, are not fetched. A broken GitHub URL will not fail the build.

The output directory is gitignored. CI builds it fresh with `npm ci` followed by `npm run docs:build`.

## `docs:preview`

Serves `docs/.vitepress/dist`. Run `docs:build` first. If the output directory is missing, preview has nothing to serve.

The default port is `4173`. The home page is at `/factory/` on that origin, for the same reason as the dev server.

Pass VitePress arguments after `--`:

```sh
npm run docs:preview -- --port 8080
```

The `package.json` script itself does not pin a port. CI does not run preview.

## `icons`

Reads `docs/public/favicon.svg` and writes `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` and `apple-touch-icon.png` into `docs/public/icons/`. Commit those PNGs with the SVG. The docs build does not run this script. It needs Chrome on the machine. Set `CHROME_PATH` when the executable is somewhere else. See [VitePress config](/reference/configuration#installed-app).

## Dependency install

| Command | When |
| --- | --- |
| `npm ci` | CI, and a clean local install from the lockfile |
| `npm install` | After you change `package.json` dependencies |

Runtime dependencies are `yaml` at `2.9.1`, `zod` at `4.6.7`, `express` at `^5.3.0` (lockfile `5.3.0`), `fast-xml-parser` at `5.12.1`, `playwright-core` at `1.65.2` and `pngjs` at `7.0.0`. `@types/express` is a dev dependency at `^5.0.6`, and `@types/pngjs` at `6.0.5`. Direct dev dependencies include `vitepress` at `1.6.4`, `mermaid` at `11.17.2`, `vitepress-plugin-mermaid` at `2.0.17`, `vitest` at `5.1.2`, `vite` at `8.4.1` (Vitest’s peer; VitePress keeps its own Vite 5), `tsx` at `4.23.15`, `typescript` at `5.9.3`, `@types/node` at `22.20.7`, `knip` at `6.49.0`, `oxlint` at `1.95.0`, `oxlint-tsgolint` at `7.0.2009`, `@nkzw/oxlint-config` at `4.1.0`, `react` at `19.3.1`, `react-dom` at `19.3.1`, `react-icons` at `5.7.0`, `react-router` at `7.18.7`, `@types/react` at `19.3.3`, `@types/react-dom` at `19.3.0`, `@vitejs/plugin-react` at `6.3.1`, `@testing-library/react` at `16.3.3`, `jsdom` at `31.0.1` and `playwright-core` at `1.65.2`. `engines.node` asks for Node.js `>=22.18`. npm only enforces `engines` when `engine-strict` is enabled; it is not enabled here. The workflow still installs Node.js 22 so CI matches the version used to verify the build.
