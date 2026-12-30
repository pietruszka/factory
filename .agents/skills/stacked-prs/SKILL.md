---
name: stacked-prs
description: >-
  Create, extend, update or merge a GitHub stack of pull requests in this repo.
  Use when someone says "PR stack", "stacked PRs", "stos PR-ów", asks for
  several dependent PRs, or when changing or merging a PR that is in a stack.
---

# stacked-prs

"PR stack" means GitHub's [stacked pull requests](https://docs.github.com/en/pull-requests/how-tos/stacked-pull-requests). PRs that only target each other's branches are not a stack until they are linked as one on GitHub.

## Rules in this repo

- One ticket per PR. The bottom PR targets `main`; each PR above targets the branch of the PR below it. All branches are in this repository, not a fork.
- Each PR title matches `type(FAC-N): summary` (checked by CI). Each body follows the PR template and links its ticket and the PR below it.
- Run `npm run check` on a layer before opening the PR above it.
- Do not merge unless the owner asks. The repo allows squash merges only.

## Pick the tool

Use `gh stack` where it works (Git 2.36+, a logged-in `gh`). Install it once with `gh extension install github/gh-stack`. Where only `gh api` REST calls work, such as a Claude Code cloud session, use the REST column.

| Step | `gh stack` | REST and git |
| --- | --- | --- |
| Find a PR's stack | `gh stack view --json` | `gh api "repos/pietruszka/factory/stacks?pull_request=<pr>"` |
| Start | `gh stack init <branch>`, commit | `git switch -c <branch> origin/main`, commit |
| Next layer | `gh stack add <branch>`, commit | `git switch -c <branch>` from the layer below, commit |
| Open PRs | `gh stack submit --auto` (drafts), then set each title and body | push, then create each PR with the branch below as `base` |
| Link open PRs | `gh stack link <bottom> <next> <top>` | `POST .../stacks`, below |
| Add on top | `gh stack submit --auto` | `POST .../stacks/<stack>/add`, below |
| Dissolve | `gh stack unstack <stack>` | `gh api -X POST repos/pietruszka/factory/stacks/<stack>/unstack` |

Pass the arguments shown. Bare `view`, `submit`, `init`, `add` and `checkout`, and any `switch` or `modify`, can open a prompt and hang an agent.

```bash
# Link existing PRs, bottom to top (at least two)
echo '{"pull_requests": [101, 102, 103]}' | gh api -X POST repos/pietruszka/factory/stacks --input -

# Append only the new PRs to stack 42
echo '{"pull_requests": [104]}' | gh api -X POST repos/pietruszka/factory/stacks/42/add --input -
```

`<stack>` is the stack's own number, not a PR number. Each PR's base must already be the head branch of the PR before it. A `404` from `/stacks` means stacks are off for the repo: say so, do not fall back to unlinked PRs silently.

## Change a lower layer

Commit on the layer that owns the change, never on the top branch. Then replay every layer above it.

- With `gh stack`: `gh stack rebase --upstack`, then `gh stack push`.
- With git: note the old tip of the changed branch first. For each branch above, bottom to top, run `git rebase --onto <new-parent> <old-parent-tip> <branch>`, then `git push --force-with-lease origin <branch>`. Note each branch's old tip before you rebase it, because the next one needs it.

A rebase rewrites the branches above. Before you force-push a branch with an open PR, tell the owner why. If another person or agent works on one, tell them before you push.

## Merge

Merging a PR also merges every open PR below it. If one of them cannot merge, none do. Use the merge box on GitHub or `gh stack merge <pr> --yes --squash`. `gh pr merge` cannot merge a stack.

After a partial merge GitHub rebases the remaining branches and retargets the lowest one to `main`. Update local branches before more work: `gh stack sync`, or `git fetch` and reset each clean local branch to its remote.

## Check

Read the stack back and confirm the PRs are listed bottom to top:

```bash
gh api "repos/pietruszka/factory/stacks?pull_request=<pr>" --jq '.[] | {number, prs: [.pull_requests[].number]}'
```

All `gh stack` flags, exit codes and conflict recovery: [upstream skill](https://github.com/github/gh-stack/blob/main/skills/gh-stack/SKILL.md). REST fields: [Stacks API](https://docs.github.com/en/rest/pulls/stacks).
