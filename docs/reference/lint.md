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

`no-runtime-typeof`, `no-unknown-parameters`, `no-unknown-returns`, `no-unknown-type-aliases`, `no-unsafe-dictionary-type`, `no-known-value-widening`, `no-shape-in-symbol-names`, `no-conditional-empty-object-spread`, `require-readable-spacing` and every Effect rule stay unregistered. FAC-84 records the decision for each rule left off.
