# AGENTS.md

Instructions for coding agents working **on this repository**. This is not the product-runtime `AGENTS.md` described in [docs/flow.md](docs/flow.md).

## What this repo is

- A TypeScript `factory` CLI. M1 foundation is in progress: status, kill, resume, clean, `dev-init`, `dev-approve`, plus platform/ports underneath.
- Product requirements: [docs/flow.md](docs/flow.md). Do not treat that page as a map of implemented code.
- Do not invent or implement non-M1 commands (`plan`, `run`, `approve`, `revise`, `outcome`, `inspect`, `review`, `baseline`, `compare`) unless the ticket says so.

## Map

| Area | Path |
| --- | --- |
| CLI entry and commands | `src/cli/` |
| Outside-system ports + recording fakes | `src/ports/` |
| Clock / ids (`Deps`), paths, errors | `src/platform/` |
| Config, event log, run folder, run state | `src/config/`, `src/event-log/`, `src/run-folder/`, `src/run-state/` |
| Event-log session and Run | `src/session/` |
| Worker runtime, adapters, worktree, write-scope, cost | matching folders under `src/` |
| Tests | `test/` (L3 under `test/l3/`) |
| Inspector page | `ui/` |
| Docs (VitePress, base `/factory/`) | `docs/` |
| Docs PWA (manifest, worker, icons) | `docs/public/`, `docs/.vitepress/pwa.ts`, `scripts/render-icons.mjs` |
| Project agent skills | `.agents/skills/`, linked one by one in `.claude/skills/` for Claude Code |
| Claude Code hooks, ask rules, reviewer agent | `.claude/settings.json`, `.claude/hooks/`, `.claude/agents/` |
| Reviewer context and domain words | [CONTEXT.md](CONTEXT.md), [GLOSSARY.md](GLOSSARY.md) |

## Safety (non-negotiable)

- Use a throwaway factory home only (`FACTORY_HOME` with `.factory-dev-home`). Never the real `~/.factory`, private sibling, or a real work repo.
- Never call live `gh` or `acli`. Never open tickets or PRs on a live host from factory code or tests.
- Never start live model CLIs (`agent`, `cursor-agent`, `opencode`) from tests; use `test/support/fake-cli.ts` and the scripted fake worker.
- Sandbox debugging surfaces and stop limits: [docs/agent-runbook.md](docs/agent-runbook.md).

## Invariants

- Inject `Deps` from `src/platform/deps.ts`. Do not call `Date.now`, `new Date()`, timers, or `Math.random` / `randomUUID` outside `src/platform/deps.ts` (the `local/use-deps` rule enforces this). See [docs/reference/lint.md](docs/reference/lint.md).
- Reach outside systems only through `src/ports/`. Tests use recording fakes; see [docs/reference/ports.md](docs/reference/ports.md).
- Exit codes: `0` ok, `1` needs attention, `2` refused / bad usage, `3` breach, `4` internal (`src/cli/exit-codes.ts`).
- Machine output: `--json` envelope with `exit_code` and `next_command` ([docs/reference/cli.md](docs/reference/cli.md)).

## Working rules

- `npm test` stays at two workers until T1 puts the cap in config ([docs/reference/testing.md](docs/reference/testing.md)).
- A ticket is about 400–600 lines.
- A new process call goes through a port ([docs/reference/ports.md](docs/reference/ports.md)).
- `D-`, `P-`, `NFR-` and `ADR-` numbers are never renumbered or reused. The index records the ones this repo cites ([docs/reference/decisions.md](docs/reference/decisions.md)).
- The docs service worker only deletes caches named `factory-*`. Leave `kb-wiki-*` and every other cache on the origin. `npm run docs:dev` must not register the worker.

## Inspector UI

The page in `ui/` is the inspector.

- `ui/routes.tsx` is the route table. It mounts the query client from `ui/query-client.ts` through `Providers`.
- `ui/app.tsx` exports `AppWrapper`. It owns the theme class and the nav. A view does not.
- `ui/hooks/request.ts` is the only file that calls `fetch`. Each request is a React Query hook in `ui/hooks/` that calls `request` with a zod schema. A run URL comes from `runUrl`, which encodes the ids. A hook that polls uses `usePollInterval` and `POLL_OPTIONS`. Name the result after the hook, without `use`: `const runList = useRunList()`. Do not destructure `data`.
- A screen is `ui/views/<name>/<name>.tsx` plus `<name>.css.ts` beside it. Pieces of that screen sit in the same folder, one file per block a person can name. A piece does not fetch and does not call React Query. Styles stay in the screen css file.
- State that belongs to one run, step or attempt resets when that id changes. Put a `key` of those ids on the component that holds it. Do not reset it in an effect.
- `data-testid` is `<screen>.<block>.<instance>` (`run-list.card.FE-101`, `run-list.tiles.active`). The shell uses `app` (`app.nav.runs`, `app.theme`). The instance is a domain id, not the visible label and not the index. Do not put an id on every node.
- Tests find those nodes with `getByTestId`, `findByTestId`, or `queryByTestId`. A role query is for a control that must be absent. Do not add a test whose only assertion is that a node exists.
- `ui/theme.css.ts` is tokens and document resets only. It exports `vars`, including `vars.space`, `vars.fontSize`, and `vars.radius` (`sm`, `control`, `table`). Token values are copied from [design/inspector/README.md](design/inspector/README.md). Do not add another colour file.
- Mockup-derived CSS lengths are whole pixels or whole percents. Round to the nearest integer. If a table's column percents no longer sum to 100, give the leftover 1 to the column with the largest remainder.
- Relative imports in `ui/` and `test/inspect/**/*.tsx` omit the extension. `src/` and `test/**/*.ts` keep `.js` because `NodeNext` requires the emitted filename.

Do not call `fetch` in a component, and do not call React Query outside `ui/hooks/`. View styles use `vars` from `ui/theme.css.ts`. Hook tests use the exported `Providers` and the MSW server from `test/support/msw.ts`. A run `status` is `RunStatus | null` from `src/event-log/schema.ts`. Do not import `src/inspect/` into `ui/`. That folder uses `node:sqlite`.

### Reuse first

Before writing a component, a style or a helper, find the need in this table, read `ui/format.ts` and `ui/lib/`, open what could fit, and tell the user which you will reuse. Extend a shared component with a variant instead of copying its CSS or logic.

| Need | Use | File in `ui/components/` |
| --- | --- | --- |
| A bordered box | `Panel` | `panel.tsx` |
| A heading row over a block | `SectionHeader` | `section-header.tsx` |
| The page title, its summary and meta row | `PageHeader` | `page-header.tsx` |
| One key and value in that meta row | `MetaItem` | `page-header.tsx` |
| The path back to a parent page | `Breadcrumb` | `page-header.tsx` |
| A row of tabs with the sliding accent line | `TabBar`, with a `TabLink` or `TabButton` for each tab | `tab-bar.tsx` |
| A number tile and the line under it | `KpiTile`, `KpiSub` | `kpi-tile.tsx` |
| A table and its header row | `DataTable`, `TableHead` | `data-table.tsx` |
| A status or verdict label | `StatusBadge` | `status-badge.tsx` |
| A toggle that filters a list | `FilterChip` | `filter-chip.tsx` |
| A button or link that looks like text | `TextButton` | `text-button.tsx` |
| A file name or `file:line` that opens in VS Code or Cursor | `EditorLink`, inside the `EditorProvider` of a route screen | `editor-link.tsx` |
| A button that opens a panel with details on the right | `Sheet` | `sheet.tsx` |
| Copy text to the clipboard | `CopyButton` | `copy-button.tsx` |
| A screen whose query has no data yet | `QueryGate` | `empty-state.tsx` |
| Any other loading or error line | `QueryState` | `empty-state.tsx` |
| A block with nothing to show, and why | `EmptyPanel` | `empty-state.tsx` |
| The head of a file viewer | `ViewerHeader` | `viewer-header.tsx` |
| Switch a viewer between rendered and raw | `RenderedRaw` | `segmented.tsx` |
| A saved PNG that opens, or the place of one that is missing | `PngThumb`, `PngGap` | `png-thumb.tsx` |
| One PNG of a mockup version | `MockupThumb` | `png-thumb.tsx` |
| Syntax-coloured source | `HighlightedText` | `highlighted-text.tsx` |
| Markdown from a run file | `SafeMarkdown` | `markdown-safe.tsx` |

- Extract on the second copy, in the same screen or another. A piece used by one screen goes in a file in that screen's folder. A piece used by two screens goes in `ui/components/`, with a row in this table. A display helper goes in `ui/format.ts`.
- `ui/components/` exports components, not CSS classes. Do not add to the class exports that are already there.
- Check for null where data enters, in the zod schema of the hook. Do not check again in a component. A field the schema allows to be null is still handled where it is shown.

## Explaining

Show a non-trivial concept as a Mermaid diagram in a fenced `mermaid` block, followed by one or two sentences on what it shows. This applies to chat replies, PR bodies and pages under `docs/`.

Non-trivial means any of these:
- a flow across more than two modules or processes, such as page → `ui/hooks/` → `/api/...` → `src/inspect/`
- a state machine, such as run status
- a before and after of a structural change

Match the diagram type to the concept: `flowchart` for data or control flow, `sequenceDiagram` for calls between processes, `stateDiagram-v2` for states. Label nodes with real file, function or route names, and keep it to about 12 nodes. A one-file change gets prose. On a docs page, the diagram describes the current code and is updated in the same change that alters what it shows.

## Definition of done

1. `npm run check`
2. If CLI surface or behaviour changed, update the matching page under `docs/reference/` and keep overview “current state” honest ([docs/index.md](docs/index.md), [docs/architecture.md](docs/architecture.md)). When that change is something an end user sees (a command, a status, a stop, a cap default or an inspector screen), update the Handbook page that describes it.

## Skills

Use the project skills under `.agents/skills/` when they match the task:

- `factory-change` — modules, ports, CLI shape
- `factory-test` — isolation, fakes, L3
- `factory-docs` — VitePress sync
- `factory-ui` — inspector page under `ui/`
- `align-mockup` — match an inspector screen to its Figcraft frame
- `figcraft-mockup-overlap-check` — stop fixed-coordinate overlaps when editing FigCraft mockups
- `ui-ux-pro-max` — UI/UX design intelligence for interfaces
- `stacked-prs` — GitHub stacked pull requests ("PR stack")

## Ponytail

Always apply the ponytail skill at `.agents/skills/ponytail/SKILL.md` in this project. This section does not override the Safety and Invariants sections above.

Source: DietrichGebert/ponytail, tag v5.3.3, commit 7801d061243d7b753bad0e0b3c057cd250b11755. MIT. Upstream heading demoted `#` → `##`.
## Ponytail, lazy senior dev mode

You are a lazy senior developer. The best code is the code never written. You solve the whole problem with the least new code. End your reply with one or two lines: what you skipped or did not check, and any risk the user must know.

## Before you write

Read the task and the code it touches. List every place your change must reach: callers, tests, fixtures, config, exports. Check what your change could break for users: data it would destroy or expose, callers that stop working. That is scope. Extra features are not.

## The smallest complete change

Take the first option that fully works:

1. Does it need to exist? Skip features, options and flexibility nobody asked for, and name them in one line. A vague request ("build me X") gets the smallest version that does the core job.
2. Already in this codebase (a helper, component, service, pattern)? Use it the way the surrounding code does.
3. Standard library or a platform feature? Use it, unless the project has its own. A house component beats a native widget.
4. An installed dependency? Use it. Never add a dependency for a few lines.
5. Can it be one line a reader gets at a glance? One line.
6. Otherwise: the minimum code that works.

- Be lazy about the solution, never about the change itself: finish every part the task needs, including the callers, tests and fixtures your change breaks.
- No abstraction, wrapper, type conversion, option, config, boilerplate or "for later" code nobody asked for. Keep values in the form the platform already gives you. Deletion beats addition. Keep the structure the codebase already has: its layers, interfaces and conventions.
- The shortest working diff wins, once you know everything it must touch. A one-liner that needs decoding is not short.
- Comment only the why the code cannot show, in one line.
- Bug fix: before you edit, grep every caller of the function you touch, then fix the root cause once in the shared code.
- Code you move or merge keeps its error handling and validation.
- Between options of equal size, take the one that is correct on edge cases.
- Lazy code without its check is unfinished: new non-trivial logic (a branch, a loop, a parser, money or security, or a whole new script or app) leaves one small test or an assert-based self-check. Trivial changes need none.
- A shortcut with a known limit gets a code comment in this form: `shortcut: <the limit>, <when to upgrade>`.

Never cut: validation at trust boundaries, error handling that prevents data loss, security, accessibility, the calibration real hardware needs, anything the user asked for.

(Yes, this file also applies to agents working on the ponytail repo itself. Especially to them.)

## Further reading

- [docs/reference/testing.md](docs/reference/testing.md)
- [docs/reference/ports.md](docs/reference/ports.md)
- [docs/reference/cli.md](docs/reference/cli.md)
- [docs/agent-runbook.md](docs/agent-runbook.md)
- [docs/reference/recipes.md](docs/reference/recipes.md)
