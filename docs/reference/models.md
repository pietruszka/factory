---
title: Model IDs by role (FAC-6)
description: FAC-6 model selection by role, preflight gates, and price-table provenance.
---

# Model IDs by role (FAC-6)

This page captures FAC-6 `[M0-5]` for home-level `config.yaml` `models:` defaults and preflight rules. The other config keys, the per-repo files and the merge are on [Factory config](/reference/factory-config).

## Decision table

| Role | CLI | Model ID | Family | Temporary | Note |
| --- | --- | --- | --- | --- | --- |
| planner | `cursor-agent` | `gpt-5.3-codex-high` | `gpt` | no | baseline |
| builder | `cursor-agent` | `gpt-5.3-codex-high` | `gpt` | no | baseline |
| reviewer | `cursor-agent` | `claude-opus-5-5-high` | `claude` | yes | TEMPORARY per D-37 until Copilot CLI follow-up passes |
| filter | `cursor-agent` | `gpt-5.3-codex-high` | `gpt` | no | second opinion on review findings; must differ from the reviewer |
| visionJudge | `null` | `claude-opus-5-5-high` | `claude` | no | still open: Cursor agent has no headless image input path yet; see [CLI facts (FAC-4)](/reference/cli-facts) |
| explorer | none | none | none | no | optional: the reviewer's model when not set; checks the criteria in the [running app](/reference/review#the-explorer) |

## Preflight gates (NFR-45)

`npm run preflight` validates:

- required roles exist: `planner`, `builder`, `reviewer`, `filter`, `visionJudge`. `explorer` is optional; when set, it gets the checks below like any role
- no disallowed fast variants (`-high-fast` and any ID ending in `-fast`)
- planner and builder are same family
- reviewer and vision judge are same family
- the filter model id differs from the reviewer model id, compared without the provider prefix; the family may be the same
- each configured CLI is in the usage-reporting allowlist (`cursor-agent`, `opencode`) based on [CLI facts (FAC-4)](/reference/cli-facts) row 2
- each non-null CLI model ID exists in that CLI's model list (`agent models` parsing the `  - id` / `  * id (default)` lines after the `Available models:` header; `opencode models` parsing one `provider/model` id per line). For OpenCode 2.x the list comes from the background service, never `--standalone`. Preflight runs it from the system temp folder, because the service cannot read `~/Documents`. It polls up to 10 times, 2 s apart, until the configured ids appear, because plugin models load a few seconds after the first request.
- provider prefixes such as `cursor-acp/` are stripped before the family and fast checks, so `cursor-acp/gpt-5.3-codex-high-fast` is rejected and `cursor-acp/claude-…` derives `claude`

A different family for the reviewer and vision judge than for the planner and builder is recommended. It is not a preflight error. One model for every role except `filter` is valid, including `grok-4.7` for budget or testing. Defaults stay on two families.

`npm run m2:exit` refuses unless planner, builder and reviewer are `cursor-agent` / `grok-4.7` / `grok`, and visionJudge is `cli: null` / `grok-4.7` / `grok`. It also refuses unless the throwaway home `rate_table` has finite numeric `inputPer1M`, `outputPer1M`, `cacheReadPer1M` and `cacheWritePer1M` for `grok-4.7` (zero is allowed). No grok-4.7 price is shipped in `src/cost/price-table.ts`. FAC-40 is not a dependency of this script. See [M2 exit report (FAC-81)](/reference/m2-exit-report).

When any check fails, preflight exits non-zero and prints each violation.

`npm run preflight` stays the model-only entry. The unified `preflight` library in [Preflight](/reference/preflight) runs the same checks (with an injected model catalog) together with the Node and git versions, config drift and the OpenCode protected-folder check.

## OpenCode with Cursor models (`cursor-acp/`)

OpenCode reaches the Cursor subscription through the `cursor-acp/` provider. Availability checked with `opencode models` on 2026-11-21, on 1.19.5 and again on 2.3.2:

| Role model | Via Cursor agent | Via OpenCode (`cursor-acp/`) |
| --- | --- | --- |
| `gpt-5.3-codex-high` (planner, builder) | yes | yes: `cursor-acp/gpt-5.3-codex-high` (1.19.5 and 2.3.2) |
| `claude-opus-5-5-high` (reviewer, vision judge) | yes | 2.3.2: yes, `cursor-acp/claude-opus-5-5-high`; 1.19.5: no (newest Opus was 4.7) |

The defaults above are unchanged. For `cursor-acp/` models OpenCode reports a real cost on `step_finish.part.cost` on both 1.19.5 (`0.00490775`) and 2.3.2 (`0.00429235` for one `PROBE_OK` on `cursor-acp/gpt-5.4-nano-none`), so no price-table estimate is used for them (probe result on [CLI test run report](/reference/cli-test-run-report#opencode-via-cursor-acp)).

## Cost estimate sources

`src/cost/price-table.ts` stores token prices per 1M tokens and source metadata.

| Model ID | Input | Cache write | Cache read | Output | Source | Date | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `claude-opus-5-5-high` | 4 | 5 | 0.2 | 20 | [cursor.com/docs/models](https://cursor.com/docs/models) (`Claude Opus 5.5` row) | 2026-11-21 | known |
| `gpt-5.3-codex-high` | unknown | unknown | unknown | unknown | [cursor.com/docs/models](https://cursor.com/docs/models) (exact ID not listed) | 2026-11-21 | unknown |

If a model price is unknown, `estimateCost` returns `unknown` and adapters keep `cost: "cost_missing"`.  
If a model price is known and CLI usage tokens are present, adapters can fill cost with an estimate and mark `estimated: true`.
