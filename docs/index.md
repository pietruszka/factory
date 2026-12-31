---
layout: home

hero:
  name: factory
  text: Documentation for pietruszka/factory
  tagline: A public repository for the factory command line tool, a TypeScript project with a test suite. One page records the intended factory flow. The rest describe the files in the tree and how this site is published.
  actions:
    - theme: brand
      text: Getting started
      link: /getting-started
    - theme: alt
      text: End-to-end flow
      link: /flow
    - theme: alt
      text: Architecture
      link: /architecture

features:
  - title: Intended product flow
    details: The MVP requirements for a personal software factory, from a ticket or a PR to a draft the Developer merges. Full Flow A/E/F/H is not built yet; M1 proves the foundation.
    link: /flow
    linkText: Read the flow
  - title: M1 CLI and platform layer
    details: The `factory` command ships version, help, status, kill, resume, clean, and dev harness commands, with a `--json` envelope and fixed exit codes. Ports, Deps, run state and tests sit under it.
    link: /architecture
    linkText: See what is in the tree
  - title: Docs are Markdown in this repo
    details: Pages live under docs/ and are built with VitePress 1.6.4. Local search runs in the browser. There is no separate docs host or CMS.
    link: /reference/configuration
    linkText: Site configuration
  - title: Published from main
    details: GitHub Actions builds the site on every push to main and deploys it with the official GitHub Pages actions. The project-site base path is /factory/.
    link: /reference/pages-workflow
    linkText: Publishing workflow
---

## Current state

::: info
The name "factory" refers to the personal software factory in [End-to-end flow](/flow). That page is the MVP requirements. This repository holds the factory command line tool. M1 ships the foundation CLI (`version`, `help`, `status`, `abandon`, `kill`, `resume`, `clean`, `init`, `dev-init`, `dev-approve`) plus platform, ports and run-state. `factory plan`, `factory approve`, `factory revise` and `factory run` exist. `factory plan --replace` abandons an open run of that ticket, then plans. `factory abandon` ends an open run as `abandoned`, keeps the worktree and frees the slot. `factory run` plans a ticket, or builds an approved flow A ticket through the gates, verifiers, review and a draft pull request. Flow E is accepted at T0 or T1; after approval, `factory run` proves the bug with a failing test in `reproducing`, or stops as `cannot_reproduce`, and then builds as on flow A. The confirmed test is frozen at once, and the fix passes only when that test and every other test pass. On a UI change of flow A, E or H the explorer checks the acceptance criteria in the running app after the review; its verdicts do not stop the run. The draft pull request of a bug shows the root cause and the regression test. Flow H, a chore, is accepted at T0 only: a major bump, a runtime dependency or a new package is refused. `factory plan --mockup` and `factory run --mockup` attach an approved PNG of a UI ticket, and the mockup check compares it with a screenshot of the worktree's UI. `factory refine` starts flow C for any readable ticket: it answers what the code can, lists the open questions and writes both to the run folder only, with a FigCraft mockup for a UI ticket. The run then waits, and `factory resume --approve` or `--changes` answers it; `factory plan` then plans from the approved files. Flow F is refused toward `factory review`, which reads a pull request and its ticket, runs the gates on the PR head and checks the ticket's criteria, then has a second model filter the findings; it drafts `review.md`, copies it to the clipboard and posts nothing. `factory resume` re-enters that pipeline at the phase the run left and rechecks the plan hash. A planning `timeout` with no `plan.md` re-runs the planner. Any other stop that has not reached building is recovered with `factory abandon`, then `factory plan`. `factory inspect` serves a read-only run list, run detail (header, worktree path, steps, timeline, event log, gate evidence) and a step page on 127.0.0.1. A plan step shows `plan.md` on that page. A flow C run has a read-only Refinement tab with its questions, decisions, criteria and mockup PNGs. Timeline is `/runs/<run_id>`, Gates & verifiers is `/runs/<run_id>/gates`, Event log is `/runs/<run_id>/events`, and Flow, a map of the steps and where the run is in them, is `/runs/<run_id>/flow`. A row on that tab can open its payload. The run page names a missing folder and a missing outcome on an old `passed` run, and the step page says `missing` for a prompt that is not on disk. The step page has a Conversation tab for the redacted log of that attempt. The steps table links to that page. A missing attempt opens the latest attempt of that step. An open run polls and shows the live process. `factory baseline` and `factory compare` are not implemented yet. `npm run m2:exit` is the opt-in live script for the M2 exit. The [M2 exit report (FAC-81)](/reference/m2-exit-report) records the 2026-12-08 live pass (three of three `passed`). The OpenCode smoke (M2-13) was not run and is deferred. `npm run m3:exit` is the opt-in live script for flows E and F on the `todo-v1` sample. The [M3 exit report (FAC-134)](/reference/m3-exit-report) records the L3 result and the live passes: flows E and F each passed 3 of 3. The [M4 exit report (FAC-252)](/reference/m4-exit-report) records the L3 result for flow H, the canaries and the mockup check; one live chore and one live UI task have passed, the UI task after a resume. The [M8 exit report (FAC-262)](/reference/m8-exit-report) records the L3 result for flow C and one pass with a real `figcraft-cli`; it has not run with a real model yet. A front-door skill at skills/factory/SKILL.md tells an agent client to run these commands and pass on their output; npm run skill:install copies it into the .agents/skills folder of the user home.
:::

This site is the documentation for the Git repository [pietruszka/factory](https://github.com/pietruszka/factory). It is not a guide to a framework or a library of that name. The product those requirements describe is [End-to-end flow](/flow).

| Fact | Value |
| --- | --- |
| Repository | Public GitHub repository `pietruszka/factory` |
| Default branch | `main` |
| Application source | `src/`: platform, ports and the M1 `factory` CLI. See [CLI](/reference/cli) |
| Agent instructions | Root `AGENTS.md`, `CONTEXT.md`, `GLOSSARY.md` and `.agents/skills/` |
| License file | None |
| Package | `package.json` builds the CLI (`npm run build`, `bin.factory`), runs the gates and builds this docs site |
| Public Pages URL | <https://pietruszka.github.io/factory/> |
| Installed app | Scoped to `/factory/`. `docs:dev` does not register the worker. See [Getting started](/getting-started#install-the-site) |
| Product flow | [End-to-end flow](/flow). Requirements; M1 foundation is in the tree |

That address is live. Pages is set to GitHub Actions, and the site is public. See [GitHub Pages workflow](/reference/pages-workflow).

## Who these pages are for

- Someone reading the intended factory flow. See [End-to-end flow](/flow). M1 foundation exists; flow E can plan and reproduce a bug.
- Someone cloning the repository, who needs the build, lint and test commands. See [npm scripts](/reference/scripts).
- Someone editing the docs, who needs the scripts, the config, and the Pages workflow.
- A coding agent or contributor changing application code: follow root `AGENTS.md`, `CONTEXT.md` and `GLOSSARY.md`, and keep [Architecture](/architecture) aligned with the tree.

