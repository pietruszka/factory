---
title: Lint
description: What `npm run lint` runs and the rules it enforces.
---

# Lint

`npm run lint` runs `oxlint -c oxlint.config.ts src test scripts`, then `knip`. Oxlint needs Node.js `>=22.18` to load the TypeScript config.

## Setup

- Type-aware mode is `options.typeAware: true`, backed by `oxlint-tsgolint`. The type-aware rules apply to `src/**/*.ts` only.
- `categories.correctness` is off. The other enabled rules are the migrated set listed in `oxlint.config.ts`.
- `dist/**` and `scripts/sandbox/**` are ignored.
- Chained assertions are off for `test/**/*.ts`.

## Curated rules

All are errors.

- `quality/no-chained-type-assertions`
- `quality/no-widen-then-assert`
- `quality/no-object-parameters`
- `quality/no-reflect-apply`
- `quality/no-reflect-get`
- `quality/no-array-filter-map`
- `quality/no-reduce-accumulator-copy`
- `oxc/no-accumulating-spread`
- `local/no-module-mocking`
- `local/use-deps` (P-14), on `src/` except `src/platform/deps.ts`
- `local/no-home-paths` (NFR-33), on `src/` except `src/platform/paths.ts`
- `local/require-safety-comment`, on `src/` only

## SAFETY comments

Every non-const `as` assertion in `src/` needs a line comment directly above its statement:

```ts
// SAFETY: <one sentence naming the check that already passed>
```

`as const` is exempt. `test/` and `scripts/` are exempt.

## Rules left off

Counts are diagnostics from a throwaway Oxlint run that was not committed. A copy of the repo, a throwaway config that enables only these nine rules at error, and the upstream anti-slop plugin at commit `13909c9e07590f5a85d93c62712259fe14a883f7` (MIT, the commit the `@nkzw/oxlint-config` 4.1.0 quality plugin was adapted from), default options, over src, test, and scripts. For the five rules that package also ships, its quality plugin reported the same counts. One line can be reported twice. Files are distinct files. The run reported 2,321 diagnostics. `require-readable-spacing` is 1,935 of them: 1,071 in src, 820 in test, and 44 in scripts.

`@nkzw/oxlint-config` 4.1.0 ships five of these nine from its quality plugin: `no-unknown-returns`, `no-unknown-type-aliases`, `no-unsafe-dictionary-type`, `no-known-value-widening`, and `no-conditional-empty-object-spread`. It does not ship `no-runtime-typeof`, `no-unknown-parameters`, `no-shape-in-symbol-names`, `require-readable-spacing`, or any Effect rule. A rules entry can turn a shipped rule on later. The four that are not shipped need a plugin source this repo does not have. This ticket does not add that source and does not add a rules entry.

There is no direct effect dependency and no effect import in src, test, or scripts. Every Effect rule stays off. Revisit only if Effect is added as a direct dependency. Those rules are `no-manual-effect-error-tag`, `no-manual-tag-comparison`, `no-manual-tagged-construction`, `no-service-constructor-imports`, and `prefer-effect-match`.

Compliant code for the six evidence rules is a Zod schema at the boundary and an inferred type. `zod` 4.6.7 is already a dependency, imported by ten src files: `event-log/schema.ts`, `event-log/payloads.ts`, `event-log/writers.ts`, `config/schema.ts`, `config/load.ts`, `config/models.ts`, `status/list-runs.ts`, `cli/schemas.ts`, `adapters/step-result.ts`, and `preflight/models.ts`.

None of the nine is enable now. `oxlint.config.ts` stays as it is.

| Rule | Hits | Representative locations | Compliant code | Cost | Risk | Recommendation |
| --- | --- | --- | --- | --- | --- | --- |
| `no-runtime-typeof` | src 77 (30 files); test 37 (11 files); scripts 0 | `src/ports/acli-ticket-source.ts:12`, `src/adapters/opencode.ts:35`, `src/redaction/redact.ts:33` | Parse at the I/O boundary into an inferred type. A typeof check does not establish the contract. | Large. 77 hits in 30 src files and 37 in 11 test files, in boundary parsers. | High. A mechanical rewrite drops checks without a schema. | enable after schema-first boundary parsing |
| `no-unknown-parameters` | src 35 (18 files); test 8 (7 files); scripts 0 | `src/probe/probe.ts:91`, `src/event-log/writers.ts:74`, `src/cli/main.ts:40` | Take a named domain type. Run the schema at the boundary. | Large. 35 hits in 18 src files and 8 in 7 test files. Same parsers. The quality plugin does not ship this rule. | High. Removing an unknown parameter without a typed parser changes the contract. | enable after schema-first boundary parsing |
| `no-unknown-returns` | src 10 (6 files); test 22 (16 files); scripts 0 | `src/event-log/open.ts:84`, `src/probe/probe.ts:93`, `src/platform/deps.ts:10` | Return a named domain type. The unknown return at `src/platform/deps.ts:10` (parameter `handle` at line 11) becomes a named type. | Medium. 10 hits in 6 src files and 22 in 16 test files. The quality plugin ships this rule. | Medium. Same helpers as the parameter rule. | enable after schema-first boundary parsing |
| `no-unknown-type-aliases` | src 0; test 0; scripts 0 | None | Do not add a type alias of unknown. None exists today. | Small. Zero hits in every tree. The quality plugin already ships this rule. The later ticket adds one config line and edits no source. | Low on today's code. A new unknown alias would sit beside the parsers if the rule is still unregistered after that refactor. | enable after schema-first boundary parsing |
| `no-unsafe-dictionary-type` | src 21 (15 files); test 63 (23 files); scripts 1 (1 file, `scripts/pack-todo-sandbox.ts`) | `src/plan/contract.ts:49`, `src/event-log/node-sqlite.d.ts:13`, `src/preflight/config-drift.ts:45` | Use a schema-derived value type or a finite set of keys, not an open dictionary of unknown. | Large if test is included (63 hits in 23 files). Src is 21 hits in 15 files. Scripts is 1. | Medium to high in row and JSON helpers. Src first. test and scripts are a later decision. | enable after schema-first boundary parsing |
| `no-known-value-widening` | src 35 (14 files); test 25 (17 files); scripts 2 (2 files, `scripts/pack-todo-sandbox.ts`, `scripts/sample-gates.ts`) | `src/probe/probe.ts:148`, `src/config/load.ts:74`, `src/cost/price-table.ts:33` | Keep the inferred type. Drop the explicit open dictionary or anonymous object type. `PRICE_TABLE` at `src/cost/price-table.ts:33` is one hit. | Medium to large. 35 src hits in 14 files (`src/probe/probe.ts` 9, `src/config/load.ts` 6, `src/router/route.ts` 4, `src/probe/runners.ts` 4). Test 25 in 17 files. Scripts 2 in 2 files. The quality plugin ships this rule. | Medium. Hiding known keys is the defect. This is not a one-site follow-on. | enable after schema-first boundary parsing |
| `no-shape-in-symbol-names` | src 8 (1 file, `src/config/schema.ts`); test 0; scripts 3 (1 file, `scripts/live-ticket.ts`) | `src/config/schema.ts:51`, `src/config/schema.ts:119`, `src/config/schema.ts:130` | A rename of `CONFIG_SHAPE`, `shape`, and `partialShape`. | Small. Eight diagnostics in one src file and 3 in one script. The quality plugin does not ship this rule. | Low value. The eight src diagnostics are those three names at the declaration and at uses. `shape` is schema vocabulary. | keep off |
| `no-conditional-empty-object-spread` | src 25 (13 files); test 14 (9 files); scripts 0 | `src/worker-runtime/map-result.ts:12`, `src/cli/resume.ts:103`, `src/run-state/step-runner.ts:126` | Build the object in separate statements. An absent property is not an undefined property. There is no safe autofix. | Medium. 25 hits in 13 src files and 14 in 9 test files. Heaviest src files: `src/worker-runtime/map-result.ts` 4, `src/cli/resume.ts` 3, `src/run-state/step-runner.ts` 3. The quality plugin ships this rule. | Medium. A rewrite that stores undefined changes meaning. | enable after conditional-spread rewrite |
| `require-readable-spacing` | src 1,071 (98 files); test 820 (111 files); scripts 44 (5 files) | `src/cli/router.ts:62`, `src/cli/router.ts:65`, `src/cli/router.ts:67` | A blank line before the statement. Upstream has an autofix. | Large. 1,071 diagnostics in 98 src files, 820 in 111 test files, 44 in 5 script files. Densest src files: `src/preflight/models.ts` 59, `src/plan/contract.ts` 52, `src/probe/probe.ts` 44. The quality plugin does not ship this rule. | High churn. No formatter is installed (no prettier, oxfmt, dprint, or biome). A later formatter would fight this autofix. | keep off |

Both redact paths are hits. `src/redaction/redact.ts:33` is a typeof hit and `:48` is an unknown parameter and an unknown return. `src/probe/redact.ts:10` is a typeof hit and `:9` is an unknown parameter and an unknown return.
