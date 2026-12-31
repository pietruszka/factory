---
title: Plan contract (FAC-71)
description: The context pack, the front matter keys of plan.md, the parts of a plan, the repro block of a bug plan, how a plan is validated, the retry of one invalid plan, blocking questions and the protected-glob limit (FAC-71).
---

# Plan contract (FAC-71)

`factory plan` writes a context pack, asks the planner for `plan.md`, and checks that its front matter is a contract. The code is `src/plan/contract.ts` and `src/plan/context-pack.ts`. For every step of the command, see [How factory plan runs](/reference/cli#how-factory-plan-runs).

## Context pack

`<run folder>/runs/<runId>/context/pack.json` (mode 0600) is written after the ticket is read and before the worktree exists. Its keys are `schema_version` (the number `1`), `key`, `summary`, `description`, `acceptance_criteria`, `criteria`, `status`, `labels`, `links`, `flow`, `tier`, `base_commit`, `gates`, `gates_cwd`, `protected_globs` and `forbidden_globs`. A run planned from an approved flow C run also has `refinement`, and `risk_tiers` when the ticket names no path or holds [slash text](/reference/router#planning-from-an-approved-run-fac-259). It holds no `secrets`, `models`, `rate_table` or `caps`. `criteria` is `{ ac, text }` numbered from 1 by `splitCriteria`: one per bullet (`-`, `*`, `1.` or `1)`), or the whole text as criterion 1 when there is no bullet.

The prompt names the context pack by its absolute path and does not copy it into the worktree. A planner CLI that cannot read outside the worktree will not see the pack. That check is manual and is not a test.

## Front matter

`plan.md` starts with a line `---`, then YAML with these keys and no others, then a line `---`. The body is free text. A flow E plan has one more required key, [`repro`](#the-repro-block-of-a-flow-e-plan).

| Key | Rule |
| --- | --- |
| `allowed_paths` | Non-empty list of non-empty strings. Each entry is a worktree-relative glob: no leading `/`, no `\`, no empty segment, and no `.` or `..` segment. One trailing `/` is a folder. |
| `deny_paths` | The same glob rule. The list may be empty. |
| `ac_checks` | List of `{ ac, test }` or `{ ac, manual }`; `test` is `<file>::<name>`, and the file is a worktree-relative path that does not end in `/` and has no `..` segment and no `*` or `?`; one entry for every criterion |
| `open_questions` | Optional list of `{ question, blocking }`; `blocking` defaults to false |
| `parts` | Optional ordered list of `{ title, goal, allowed_paths, criteria }`. See [Parts of a plan](#parts-of-a-plan-fac-328) |

Any other key, including `ticket`, is refused. An `ac_checks` entry for a criterion that does not exist is ignored. A test file that is absolute, ends in `/`, or has a `..` segment or a `*` or `?` is refused with `plan.md ac_checks entry for criterion 1 test file "../x.test.ts" must be a relative path with no ".." segment and no "*" or "?".` The criterion number and the file are the ones from the entry. `validatePlan` is pure and returns the first error only, for example `plan.md front matter is missing allowed_paths.`

A question with `blocking: true` means the plan cannot be approved: the run stops at `awaiting_approval`, `factory plan` exits 0 with `approvable: false` and no `next_command`, and `factory status <ticket>` says so. `factory approve` and the build open the plan with `openApprovedPlan` (`src/run-state/approved-plan.ts`), which checks it again with `validatePlan`, using `criteria` and `protected_globs` from `context/pack.json`, and the approval rule is on [Run folder](/reference/run-folder#approval-integrity).

## Parts of a plan (FAC-328)

There is one ticket, one plan and one approval. `parts` divides the plan into functional parts, in the order they are to be built. A plan without the key has one part that covers everything, so an older plan stays valid.

```yaml
parts:
  - title: "Store the due date"
    goal: "A todo keeps an optional due date."
    allowed_paths: [src/todos.ts, test/todos.test.ts]
    criteria: [1]
  - title: "Show overdue todos"
    goal: "The list marks a todo whose due date has passed."
    allowed_paths: [src/list/**, src/todos.ts]
    criteria: [2, 3]
```

- `title` and `goal` are non-empty text.
- `allowed_paths` is a non-empty list with the glob rule above. Each entry stays inside one entry of the plan's `allowed_paths`. Two parts may share a path.
- `criteria` is a non-empty list of criterion numbers. Every criterion of the ticket is in exactly one part, and a number the ticket does not have is refused.
- A test file named in `ac_checks` belongs to one part only: `plan.md ac_checks test file test/todos.test.ts is in parts 1 and 2. A test file belongs to one part only.`
- Only a flow A plan may have more than one part.

The flow A prompt asks for one part for each feature that a user could use on its own, even when each is small. A ticket with one feature is one part, also when it changes many files, unless it needs more than about 600 changed lines. The split is by function, not by layer or file type, with shared foundations first, where each part passes lint, typecheck and tests with only the parts before it. The planner does not refuse a ticket because of its size. A change to a part voids the approval, like any other change to the front matter.

`factory plan` shows [the most the whole run may use](/reference/caps#a-plan-with-parts-fac-328). `factory run` builds the plan [part by part](/reference/run-state#a-plan-with-several-parts-fac-329).

## The repro block of a flow E plan

A bug plan says how the bug will be reproduced before any code is written. `repro` is required on flow E, and on every other flow it is refused as an unknown key. A flow E plan without it fails with `plan.md front matter key repro is required for flow E.`

```yaml
repro:
  test: "test/todos.test.ts::ticks only the chosen todo"
  approach: "Add two todos, then tick the second one."
  expected_failure: "The first todo is done and the second is not."
```

| Key | Rule |
| --- | --- |
| `test` | `<file>::<name>` with a name that is not blank, the new test that must fail on the base commit. The file follows the `ac_checks` file rule, has no `.` or empty segment and no `\`, matches `allowed_paths`, matches neither `deny_paths` nor a protected glob, and may already exist. The test name may not. |
| `approach` | Non-empty text: the steps that trigger the bug. In a run with `--evidence` it must name the evidence file and say how the test replays it |
| `expected_failure` | Non-empty text: what the failing assertion shows |

An `ac_checks` entry maps a criterion to the reproduction by naming the same `<file>::<name>`. Every other criterion needs its own check, as in flow A.

`factory plan`, `factory revise` and `factory approve` read the file at the run's base commit with `git show` and refuse a name that is there as a whole quoted string. A name built at run time, such as with `test.each`, or one joined from `describe` titles is not seen. When git cannot read the base commit, the command stops with `base_unreadable` and does not take the test as new. The inspector and `factory run` check the rest of the block and skip that read. The three fields are stored as `repro` on the `plan_contract` event. Nothing runs the test yet.

The planner prompt for flow E has a section `# Reproduce the bug first`, before the front matter rules. The prompt for flow H says that the tests already in the repo are the spec, that no new test is planned, and that a criterion maps to an existing test or to `manual`. It also asks to name each changed package under `# Goal` and to list each changed manifest and lockfile by its full path ([Verifiers](/reference/verifiers#the-verifiers)).

## Tier of the allowed paths (FAC-268)

A ticket with an approved flow C run may name no path, or hold slash text that is not a path ([Planning from an approved run](/reference/router#planning-from-an-approved-run-fac-259)). Its pack then holds the `risk_tiers` lists, and `validatePlan` refuses an `allowed_paths` entry that is T2 or that no list matches. The message names it: `plan.md allowed_paths includes package.json, which is tier T2. The ticket does not name every file, so the plan must stay in T0 and T1.` An entry with a wildcard or a trailing `/` is also refused when it may reach a T2 glob that `deny_paths` does not list. That comparison looks only at the folders before the first wildcard, so a T2 glob such as `**/*.sql` rules out every wide entry until it is in `deny_paths`.

`factory plan`, `factory revise`, `factory approve` and the build of `factory run` all make this check. For any other ticket the tier of the allowed paths is only a row of the [shadow verdict](/reference/verifiers).

## Retry and failure

An invalid `plan.md` is sent back once with the error in the prompt. A second invalid plan ends the run `needs_human`, exits 1 as `plan_invalid`, and the worktree `plan.md` is restored to its pre-step bytes, or removed when it was not there. Only a valid plan is copied into `runs/<runId>/plan.md`, from the same bytes that were validated. A symlink at the worktree path is not followed; the run ends `needs_human` with `plan.md in the worktree is a symlink.` Each check writes a `plan_contract` event.

## Protected globs

The protected globs of a run are the ones saved in its `context/pack.json`. `factory plan` takes them from the config. `factory revise`, `factory approve`, `factory run` and a `factory resume` that plans again all use the saved list, so a later config change does not alter how the plan is checked. Plan the ticket again to take the current config. The builder's [write scope](/reference/write-scope) always uses the current config, so a path protected after approval is still protected while building.

No `allowed_paths` entry may match a protected glob, except on flow H a manifest or lockfile named by its full path ([Write scope](/reference/write-scope#role-defaults)); the entry text is matched against the glob. A wider entry is not caught here: `src/**` against `src/secret/**` is accepted. Write scope still enforces protected globs when a file is written. An `allowed_paths` or `deny_paths` entry that can never match a worktree path is `plan_invalid` before a later step. `deny_paths` is enforced by the plan-conformance verifier: a changed path that matches it fails with note `in deny_paths`, and deny wins over `allowed_paths`. `forbidden_globs` is stored on the context pack and is not matched.
