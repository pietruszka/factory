---
title: Lint
description: What `npm run lint` runs and the rules it enforces.
---

# Lint

`npm run lint` runs `oxlint -c oxlint.config.ts src test scripts`, then `knip`. Oxlint needs Node.js `>=22.18` to load the TypeScript config.

## Setup

- Type-aware mode is `options.typeAware: true`, backed by `oxlint-tsgolint`. The type-aware rules apply to `src/**/*.ts` only.
- `quality/no-unknown-type-aliases`, `quality/no-unknown-returns`, `quality/no-unsafe-dictionary-type`, and `quality/no-known-value-widening` are errors for `src/**/*.ts` only. `test/` and `scripts/` stay off.
- `categories.correctness` is off. The other enabled rules are the migrated set listed in `oxlint.config.ts`.
- `dist/**` and `scripts/sandbox/**` are ignored.
- Chained assertions are off for `test/**/*.ts`.

## Curated rules

All are errors.

- `quality/no-chained-type-assertions`
- `quality/no-conditional-empty-object-spread`
- `quality/no-unknown-type-aliases`, on `src/` only
- `quality/no-unknown-returns`, on `src/` only
- `quality/no-unsafe-dictionary-type`, on `src/` only
- `quality/no-known-value-widening`, on `src/` only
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

Counts are diagnostics from a throwaway Oxlint run that was not committed. A copy of the repo, a throwaway config that enables only the nine rules FAC-84 recorded, and the upstream anti-slop plugin at commit `13909c9e07590f5a85d93c62712259fe14a883f7` (MIT, the commit the `@nkzw/oxlint-config` 4.1.0 quality plugin was adapted from), default options, over src, test, and scripts. One line can be reported twice. Files are distinct files. The run reported 2,321 diagnostics. `require-readable-spacing` is 1,935 of them: 1,071 in src, 820 in test, and 44 in scripts. Five of those nine are enabled above and are not in this table: `no-conditional-empty-object-spread`, `no-unknown-returns`, `no-unknown-type-aliases`, `no-unsafe-dictionary-type`, and `no-known-value-widening`.

`@nkzw/oxlint-config` 4.1.0 does not ship `no-runtime-typeof`, `no-unknown-parameters`, `no-shape-in-symbol-names`, `require-readable-spacing`, or any Effect rule. The four rules still in this table need a plugin source this repo does not have. This page does not add that source.

There is no direct effect dependency and no effect import in src, test, or scripts. Every Effect rule stays off. Revisit only if Effect is added as a direct dependency. Those rules are `no-manual-effect-error-tag`, `no-manual-tag-comparison`, `no-manual-tagged-construction`, `no-service-constructor-imports`, and `prefer-effect-match`.

Compliant code for the two evidence rules still in this table is a Zod schema at the boundary and an inferred type. `zod` 4.6.7 is already a dependency, imported by ten src files: `event-log/schema.ts`, `event-log/payloads.ts`, `event-log/writers.ts`, `config/schema.ts`, `config/load.ts`, `config/models.ts`, `status/list-runs.ts`, `cli/schemas.ts`, `adapters/step-result.ts`, and `preflight/models.ts`.

None of the four is enable now.

| Rule | Hits | Representative locations | Compliant code | Cost | Risk | Recommendation |
| --- | --- | --- | --- | --- | --- | --- |
| `no-runtime-typeof` | src 77 (30 files); test 37 (11 files); scripts 0 | `src/ports/acli-ticket-source.ts:18`, `src/adapters/opencode.ts:43`, `src/redaction/redact.ts:33` | Parse at the I/O boundary into an inferred type. A typeof check does not establish the contract. | Large. 77 hits in 30 src files and 37 in 11 test files, in boundary parsers. | High. A mechanical rewrite drops checks without a schema. | enable after schema-first boundary parsing |
| `no-unknown-parameters` | src 35 (18 files); test 8 (7 files); scripts 0 | `src/probe/probe.ts:91`, `src/event-log/writers.ts:73`, `src/cli/main.ts:40` | Take a named domain type. Run the schema at the boundary. | Large. 35 hits in 18 src files and 8 in 7 test files. Same parsers. The quality plugin does not ship this rule. | High. Removing an unknown parameter without a typed parser changes the contract. | enable after schema-first boundary parsing |
| `no-shape-in-symbol-names` | src 8 (1 file, `src/config/schema.ts`); test 0; scripts 3 (1 file, `scripts/live-ticket.ts`) | `src/config/schema.ts:51`, `src/config/schema.ts:119`, `src/config/schema.ts:130` | A rename of `CONFIG_SHAPE`, `shape`, and `partialShape`. | Small. Eight diagnostics in one src file and 3 in one script. The quality plugin does not ship this rule. | Low value. The eight src diagnostics are those three names at the declaration and at uses. `shape` is schema vocabulary. | keep off |
| `require-readable-spacing` | src 1,071 (98 files); test 820 (111 files); scripts 44 (5 files) | `src/cli/router.ts:62`, `src/cli/router.ts:65`, `src/cli/router.ts:67` | A blank line before the statement. Upstream has an autofix. | Large. 1,071 diagnostics in 98 src files, 820 in 111 test files, 44 in 5 script files. Densest src files: `src/preflight/models.ts` 59, `src/plan/contract.ts` 52, `src/probe/probe.ts` 44. The quality plugin does not ship this rule. | High churn. No formatter is installed (no prettier, oxfmt, dprint, or biome). A later formatter would fight this autofix. | keep off |

Both redact paths still have hits for rules in this table. `src/redaction/redact.ts:33` is a typeof hit and `:52` is an unknown parameter. `src/probe/redact.ts:10` is a typeof hit and `:9` is an unknown parameter.
