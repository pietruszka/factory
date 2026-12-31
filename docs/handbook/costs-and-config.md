---
title: Costs and configuration
description: The dollar and time caps, how cost is counted, and the config keys you change.
---

# Costs and configuration

A run has a dollar cap and a time cap. Flow A starts at $5 and 30 minutes. Those numbers come from `caps.A` in the config. A per-repo file can replace them for that repo only. When a plan has several parts, the cap applies to each part, and `factory plan` shows the total. A raise on `factory resume` counts for the part that stopped. Nothing raises a cap on its own. When the summed cost reaches the dollar cap the run stops as `budget`. When the active time reaches the minute cap it stops as `timeout`. Time spent stopped is not counted. Time spent in `awaiting_approval` is not counted toward that minute cap. Install time is, except while the run is still `awaiting_approval`. The worktree is kept either way. When the dollar cap or the wall-clock cap stops the run, factory rewrites `report.md` in `runs/<runId>/`. The run id in that file is the run that stopped.

Continue a `budget` run with an explicit raise. The shell treats `$` as special, so quote it:

```sh
factory resume FE-123 --cap '+$2'
```

`+$2` and `+$0.50` are accepted. `2`, `$2` and `-$2` are refused as `cap_invalid`. `--cap` adds dollars and does not add minutes. Dollars do not extend minutes. A `timeout` run needs minutes, or resume is refused as `minutes_required`:

```sh
factory resume FE-123 --minutes +15
```

`+15` is a whole number of minutes above zero. A grant that would still leave the run over the new limit is refused, and the cap is not changed.

Cost on a step is `reported` when the model CLI sent a numeric dollar figure. A reported zero, for a free model, counts as reported. Cost is `estimated` when there is no dollar figure but the CLI reported tokens that `rate_table` can price. A step that was expected to report usage and did not, or whose tokens cannot be priced, stops the run as `cost_missing`. Factory does not invent a price and does not store the gap as zero. The next action names the step and the fields. Fix the model CLI's report, or add a `rate_table` entry for that model. After building, resume. During planning, abandon then plan (`factory plan <ticket> --replace` does both).

The global file is `~/.factory/config.yaml`. It holds `models`, the default `caps`, `rate_table`, `secrets` and `inspector`. The repo file is `~/.factory/repos/<name>.yaml`. It holds how the checkout is matched, `package_manager`, `install`, `gates`, `risk_tiers`, and optionally `gates.test_report` and `gates.test_one`. `factory init` writes both once and never overwrites them. Objects merge key by key, and the repo file wins.

`models` names a CLI and a model id for `planner`, `builder`, `reviewer`, `filter` and `visionJudge`. `filter` checks the reviewer's findings, so its model id must differ from the reviewer's. The CLIs factory will start are `cursor-agent` and `opencode`. Copilot CLI is not used. `visionJudge` may be `cli: null`. An `explorer` entry is optional; without it the explorer uses the reviewer's model, and `explorer.rounds`, `explorer.minutes` and `explorer.usd` set its limits. A model id has to appear in that CLI's model list, and a fast variant is refused. The defaults and the price table are on the models page. This page does not repeat the sign-in steps, because the existing docs stop at that list check.

`gates.test_report` is a path, relative to `gates_cwd`, to the test report your test command writes. `factory init` does not write the key. Leave it unset and a plan with a test criterion stops at verifying, before any verify-fix step, until you set the key. A manual criterion does not need it.

`gates.test_one` is the command that runs one test, for example `npx vitest run {file} -t {name}`. Flow E needs it to prove a bug. Factory fills in both placeholders and quotes them, so a config that puts quotes around them is refused. `factory init` does not write the key. Leave it unset and a bug run stops as `needs_human` in `reproducing`, before the builder starts.

`secrets` names where a value lives. An entry is `{ env: VARIABLE_NAME }` or `{ keychain: item-name }`, never the value itself. A string that looks like a token, or a key whose name looks like a password, is refused when the file is loaded. Put the value in the environment or the keychain, and name it here.

`caps.<flow>.fix_loops` is how many times a failure goes back to the builder, 2 by default. Failed gates, failed verifiers and review findings each have their own count. With 0, the first failure stops the run as `needs_human`. A resume uses the value the config has then, and fixes from before the stop still count.

The config also has caps for flows C, E, F and H. `caps.E` applies to a bug run, and its `fix_loops` is also how many times the reproduction test may be rewritten after the first attempt. `caps.C` is $5 and 30 minutes, and applies to `factory refine`.

Details: [Caps and cost](/reference/caps), [Factory config](/reference/factory-config), [Model IDs by role](/reference/models).
