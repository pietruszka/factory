---
title: Install and first run
description: What to install, how to put factory on your PATH, and the first plan on a ticket.
---

# Install and first run

Factory is a private package in this repository. It is not published to npm. You build it from a clone and link the command yourself.

```mermaid
flowchart TD
  tools["Node, git, acli, gh, model CLI"] --> build["npm ci, npm run build, npm link"]
  build --> next["dev-init --sample todo-v0, or factory init"]
  next --> plan["factory plan, approve, run"]
```

The diagram is the setup order. The to-do sample is a local look at the files. A draft pull request comes from a repo of yours that has a GitHub origin.

You need Node.js, git 2.40 or newer, `acli` signed in to Jira, `gh` signed in to GitHub, and the model CLI named in config. `npm ci` follows `package.json`, which asks for Node.js 22.18 or newer. The `factory` command itself refuses Node older than 22.13. If `acli` is missing or not signed in, planning stops and tells you to install it or to run `acli jira auth login` yourself. Factory never logs in and never writes a Jira field. `gh` is what opens the draft pull request. You run `gh auth login` yourself. Factory does not merge, review or comment.

Each role in `~/.factory/config.yaml` names a CLI and a model id. The CLIs factory will start are `cursor-agent` and `opencode`. Copilot CLI is not used. A model id has to appear in that CLI's own model list. Sign-in is that CLI's, and this page does not add steps beyond that check.

```sh
git clone https://github.com/pietruszka/factory.git
cd factory
npm ci
npm run build
npm link
```

If your repo config has `ui`, install Playwright's ffmpeg once, from the factory checkout, so that browser sessions can record video:

```sh
npx playwright-core install ffmpeg
```

Factory never downloads it. Without it, `factory plan` and `factory run` warn and go on.

`npm link` puts `factory` on your `PATH`. Without it, run `node dist/src/cli/main.js`. `npm run skill:install` is optional. It copies a short skill that tells an agent client which `factory` command to run. The skill does not plan or approve by itself.

The repository already contains one sample app, a Vite to-do list, as tags `todo-v0`, `todo-v1` and `todo-v2`. Use `todo-v0` for a first look. It is a working app whose lint, typecheck and unit tests pass. Unpack it only into a throwaway home, never your real `~/.factory`:

```sh
factory dev-init /tmp/factory-home
FACTORY_HOME=/tmp/factory-home factory dev-init --sample todo-v0
```

That checks out the sample under the home's cache sandbox and writes `repos/todo-app.yaml`. The sample has no GitHub remote and no Jira project, so it cannot finish in a draft pull request. It is there so you can see a repo config and a checkout before you point factory at your own work. `todo-v1` plants a bug and comes with two scripted tickets. `factory plan TODO-1` plans the bug, and flow E can reproduce it. `factory review https://github.com/factory-sandbox/todo-app/pull/1` reviews a local branch of the sample for `TODO-2`. The config it writes already sets `gates.test_one`, which the reproduction needs.

On a repository you own, from that checkout, with `FACTORY_HOME` unset so the real home is `~/.factory`:

```sh
factory init
factory plan FE-123
```

Use your ticket key. `FE-123` is only the shape of one. `factory init` writes `~/.factory/config.yaml` and `~/.factory/repos/<folder>.yaml` and will not overwrite either file. The repo file's `gates` must name scripts that exist, and `package_manager` must match the lockfile. The starter `risk_tiers` put docs and Markdown on T0, `src/` and tests on T1, and lockfiles plus `.github/` on T2. Edit those lists so a small story lands on T0 or T1. A ticket with no acceptance criteria stops as `needs_human` and asks you to fill them in. A clear flow A or E ticket at T0 or T1 stops at `awaiting_approval`.

Read `plan.md` in the run folder. When it has no blocking question, `factory approve FE-123` records your approval and does not build. `factory run FE-123` then installs once, writes the change, and opens the draft pull request.

Details: [The factory command](/reference/cli), [Factory config](/reference/factory-config), [Sandbox and dev-init](/reference/sandbox).
