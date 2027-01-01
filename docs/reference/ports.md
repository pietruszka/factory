---
title: Ports (FAC-18)
description: The six ports through which the core reaches outside systems, their recording fakes and POSIX implementations, the write allow-list, resolveSecret, the unsupported_os refusal and what is deferred.
---

# Ports (FAC-18)

The core reaches outside systems only through ports: small interfaces in `src/ports/`. Tests use the fakes; macOS and Linux use the real implementations. It is a library: there is no `factory` command for it. The [worker runtime](/reference/worker-runtime) already calls it; `factory kill` will.

| Port | What it is for | Fake | Real implementation |
| --- | --- | --- | --- |
| `TicketSource` | Read a ticket: `fetchTicket(key)`. No write method. | `createRecordingTicketSource` | `createAcliTicketSource` |
| `CodeHost` | `fetchPullRequest`, `push`, `openDraftPr`, `linkStack`, `deleteBranch`. | `createRecordingCodeHost` | `createGhCodeHost` (read, push, draft open, stack link, branch delete) |
| `Spawner` | Start a child in its own process group; kill that tree. | `createFakeSpawner` | `createPosixSpawner` |
| `ProcessTable` | Record `{ pid, command, startedAt, startTime }`; say whether a pid is still that process. | `createFakeProcessTable` | `createPosixProcessTable` |
| `Platform` | OS name, clipboard, keychain. | `createFakePlatform` | `createPlatform` → `createMacosPlatform` or `createLinuxPlatform` |

| `UiBrowser` | Say whether a port is taken and a URL answers; take a screenshot at a given size. | `createFakeUiBrowser` | `createUiPorts` (`playwright-core` and the installed Chrome) |
| `BrowserDriver` | Drive one page of a Chrome that stays open, with trace and video. | `createFakeBrowserDriver` | `createPlaywrightBrowserDriver` |

`connectFigcraft` in `src/ports/figcraft.ts` starts `figcraft-cli mcp` and calls its tools over stdio ([how it is confined](/reference/cli#mockup-fac-257)). It has no recording fake: tests set `figcraft.command` to `test/support/fake-figcraft-mcp.mjs`.

`Deps` (clock, timers, ids) stays the separate seam from [Testing](/reference/testing) and is not part of `Platform`.

## Recording fakes

Each fake records every call in `calls`. Reads return what the test scripted.

- `Ticket` has `key`, `summary`, `description`, `acceptanceCriteria` (one string) and `status`, plus optional `labels` and `links`.
- `createRecordingTicketSource({ tickets })` returns the ticket for a key and records `{ method: 'fetchTicket', key }`. An unscripted key throws.
- `createRecordingCodeHost({ pullRequests, stacks })` returns the pull request for `owner/repo#number`. Drafts it opens are numbered from 1. `linkStack` returns stack 1, or nothing with `stacks: false`.

### Write allow-list

`push`, `openDraftPr`, `linkStack` and `deleteBranch` are writes. The default allow-list is empty, so a write is recorded and then throws `write_not_allowed` (exit 2). The test fails at the call. A test that expects a write calls `host.allow('push')` first. The call is recorded either way.

```ts
const host = createRecordingCodeHost({});
host.allow('push');
await host.push({
  repo: 'example-org/example-frontend',
  branch: 'feat/FE-123-example',
  worktree: 'example-worktree',
  remote: 'https://example.invalid/example-org/example-frontend.git',
});
// host.openDraftPr(...) still throws write_not_allowed
```

## The sample

In the unpacked to-do sample, `factory plan`, `run` and `review` use `createSandboxTicketSource`, which serves two scripted tickets from a file and passes any other key to `acli`. `factory review` of the sample's own pull request uses `createSandboxCodeHost`, which reads the local branch and refuses every write with `write_not_allowed`. Both are in `src/sandbox/sandbox-ports.ts`. See [Sandbox](/reference/sandbox#the-bug-task-and-the-review-task-fac-132).

## Ticket source

`createAcliTicketSource({ run? })` reads a ticket with two fixed `acli` calls and no shell: `acli jira auth status`, then `acli jira workitem view <key> --json --fields <list>`. The CLI has already accepted the key, and this source does not check it again. It has no write call, never runs `acli jira auth login` and never reads a token. Errors are chosen by exit code only; see [The factory command](/reference/cli#error-codes). `run` defaults to the real runner; tests inject a fake one, so nothing in `npm test` starts `acli`.

## Code host

`createGhCodeHost({ run? })` reads one pull request with a fixed `gh` call and no shell: `gh pr view <number> --repo <repo> --json number,title,url,headRefName,headRefOid,baseRefName,body,mergedAt`. `repo` must already be `owner/name` or `host/owner/name`. A bare name, a flag-like name, or a git URL is refused before `gh` starts. [`factory clean`](/reference/clean) passes the worktree origin when it has one (`github.com/owner/name` after the usual origin normalisation), and the bare repo name when it does not.

The result carries `number`, `title`, `url`, `headBranch` and `mergedAt`. `mergedAt` is the merge time, or null when the pull request is not merged. The number in the response has to be the number that was asked for; anything else is `pull_request_unreadable` and the merge time is not used.

`push` runs `git -C <worktree> push <remote> HEAD:refs/heads/<branch>` with no force flag, or the given `commit` instead of `HEAD`. The factory passes `factory/<ticket>-<run-id>`, the whole run id, or that name with `-part-<n>`. `deleteBranch` runs `git -C <worktree> push <remote> :refs/heads/<branch>` with no force flag. `openDraftPr` runs `gh pr create --repo <repo> --draft --head <branch> --base <base> --title <title> --body-file -` and sends the body on stdin. When that command exits 1, `gh pr list --repo <repo> --head <branch> --state open --json number,title,url` looks for a pull request the branch already has, and returns it, so a resume does not fail on its own earlier draft. The branch must start with `factory/`, or the call is refused as `code_host_branch_refused` before anything starts. There is no merge, review, comment or approve method.

`linkStack({ repo, pullRequests })` links open pull requests, bottom first, through GitHub's [Stacks API](https://docs.github.com/en/rest/pulls/stacks). It first asks `gh api --include repos/<owner>/<name>/stacks?pull_request=<first>`, and returns the number of a stack that already holds them all. Otherwise it sends `{ "pull_requests": [...] }` with `--method POST --input -`. A `host/owner/name` repo adds `--hostname <host>`. `gh` exits 1 for every HTTP error, so the status comes from the `HTTP/...` line that `--include` prints. A 404 returns nothing: the repository has no stacks. Any other failure is `code_host_failed`, `code_host_unauthenticated` or `code_host_missing`.

`run` defaults to the real runner. Tests inject one, so nothing in `npm test` starts `gh`. The recording fake is unchanged: a write that is not on its allow-list still throws `write_not_allowed`.

A missing `gh`, an auth failure, an unknown pull request and any other failed read are different errors. The choice is Node's `error.code` and gh's exit status:

| What happened | How it is told | Code |
| --- | --- | --- |
| `gh` is not installed | `error.code` is `ENOENT` | `code_host_missing` |
| `gh` could not start for another reason | another `error.code`, such as `EACCES` | `code_host_spawn_failed` |
| `gh` is not signed in | exit 4 | `code_host_unauthenticated` |
| the pull request cannot be read | exit 1 | `pull_request_not_found` |
| `gh` failed some other way | any other non-zero exit | `code_host_failed` |
| the response is not that pull request | exit 0, JSON that does not match | `pull_request_unreadable` |
| the pull request is not merged | exit 0, `mergedAt` null | no error; the caller leaves the worktree |

Exit 1 is gh's generic failure, so an unknown pull request and some other failures share `pull_request_not_found`. `factory clean` lists a failed read as skipped, does not read a file's modification time, and still exits 0. The exit column below is the error's own code.

## Spawner and ProcessTable

`Spawner.spawn({ command, args, cwd?, env? })` starts the child detached, so it leads its own process group, and records `{ pid, command, startedAt, startTime }` in the process table. `command` in the record is the program and its arguments joined by spaces. `startedAt` comes from `Deps.now()`, and `startTime` from `ProcessTable.startTime(pid)`. `env` is added to the parent's environment for the child, and a key given there wins. The returned process has `pid`, `startTime`, `exit` and `output` (the captured stdout and stderr, once both pipes closed). The worker runtime uses these: see [Worker runtime](/reference/worker-runtime).

With `background: true` the child outlives the command: its output is dropped, and it does not keep the command running. While the command still runs, [Ctrl-C](/reference/kill#ctrl-c) stops the child too.

`Spawner.killTree(pid, startTime)` returns one of:

| Result | When |
| --- | --- |
| `gone` | The pid no longer exists, or after `termTree` it is gone or a zombie, and no member of its remembered process group was left to signal. |
| `pid_reused` | The pid exists, is not a zombie remembered by `termTree`, and `ProcessTable.stillMatches(pid, startTime)` is false. After `termTree`, it is also the result when a gone or zombie pid shows up again as a live non-zombie process before any group member was signalled. Nothing more is killed. |
| `killed` | Descendants got `SIGKILL` first, deepest first, then the parent. After `termTree`, a parent that is already gone or a zombie still counts as `killed` when a remaining member of its process group was signalled. If the pid shows up again as a live non-zombie process after a member was signalled, the reap stops there and still counts as `killed`. |

`Spawner.termTree(pid, startTime)` is the polite version: the same `stillMatches` check, the same children-first walk and the same three results, but it sends `SIGTERM`. `killTree` stays `SIGKILL`; it has no signal argument. A worker that ignores `SIGTERM` is escalated by [`killRun`](/reference/kill), which calls `termTree`, waits, then calls `killTree`. Only the spawner implementations call `process.kill`; the pipeline and the commands never do.

`termTree` asks `ps -A -o pid=,ppid=,pgid=,command=` and remembers that process group on the POSIX spawner. A later `killTree` for the same pid SIGKILLs members still in the group when the pid itself is gone. When the pid is alive, the check is the same `stillMatches`. When it is gone or a zombie (`ps -o stat=` starts with `Z`), each member is signalled only if a fresh `ps -o pgid=,command= -p <pid>` still shows that group, and a member from the remembered listing only if its command is unchanged. Every `process.kill` uses a positive pid. The fake spawner remembers no group. A child that has left the group is outside this walk.

The POSIX process table identifies a process by its pid and start time, not by its command text, which `ps` prints differently per system. It asks `ps -o stat=,lstart= -p <pid>` with `LC_ALL=C` and `TZ=UTC`. A pid that is gone or a zombie has an empty start time, and an empty one matches nothing. Two times within one second match, because Linux derives the time from the boot time and can print it one second off. The fake table compares exactly and lets a test call `plantRecycledPid(pid, otherStartTime)` so `stillMatches` turns false.

The fake spawner starts nothing. It records `requests`, `terms` (the `termTree` calls) and `kills`, and hands out ascending pids. `createFakeSpawner({ reply })` scripts each child's stdout, stderr and exit code. `SpawnRequest.onChunk` is optional. The POSIX spawner calls it from the stdout and stderr `data` handlers with the same string it buffers, and still resolves `output` on `close`. `reply.chunks` is delivered to `onChunk` in order and joined into that output. When `chunks` is absent and a tap is set, a non-empty stdout or stderr string is one chunk. `createFakeSpawner({ open: true })` returns an `OpenFakeSpawner` whose `openChildren` gain a child inside `spawn`. `exit` stays pending until `finish`. `push` emits `onChunk` before `finish`. A reply that sets neither `chunks` nor `open` still resolves immediately.

## Platform

`Platform` has `os`, `clipboard.read/write` and `keychain.get(item)`. On macOS, `keychain.get` returns `undefined` for an item that does not exist. `createPlatform(os)` picks the backend.

| | `createFakePlatform({ os?, keychain?, clipboard? })` | `createMacosPlatform({ run? })` | `createLinuxPlatform({ run?, pathEnv?, warn? })` |
| --- | --- | --- | --- |
| Keychain | A map; records `keychainReads` | `security find-generic-password -w -s <item>` | Refuses with `secret_missing`; `next` says to use `env:` |
| Clipboard | A string; records `clipboardWrites` | `pbpaste`, and `pbcopy` with the text on stdin | `wl-copy`/`wl-paste`, or `xclip`; write warns and returns when neither is on PATH |

`run` is a `RunCommand`. Tests inject one and never reach the real tools. Default tests use `createFakePlatform`; nothing in `npm test` reads the real keychain or the clipboard.

## Supported systems

`assertSupportedPlatform(os)` allows `darwin` and `linux`. Anything else throws `unsupported_os` (exit 2). The message and `next` name both systems. `runCli` calls it first, with `opts.os ?? process.platform`, so on Windows no command runs, not even `version`.

## UI browser

`src/ports/ui-browser.ts` holds what the mockup verifier needs: `portTaken(port)` connects to `127.0.0.1` and `::1`, `answers(url)` accepts any HTTP response, and `screenshot({ url, width, height, path })` writes a PNG of exactly that size. The real one loads `playwright-core` only when it is used and launches the Chrome at `CHROME_PATH` or `CHROME_BIN`, else a usual install path. Nothing is downloaded. `UiPorts` is that browser, the `Spawner` that runs `ui.dev_server`, the `pages` driver of a browser session and an optional vision `judge` that production leaves out, and `createRunCommand` and `createResumeCommand` take it as `ui`. Tests pass fakes, so `npm test` starts no browser and no server.

`startDevServer` in `src/verify/dev-server.ts` is the server half of the mockup check and of the explorer: the port check, the start with a `processes` row, the wait for `ui.url` and the stop. `background` starts it as a background process.

`withPort` in `src/verify/port-lock.ts` lets one factory run at a time use a port. The mockup check and the explorer run inside it, from the port check until the server has stopped.

```mermaid
sequenceDiagram
  participant A as run A
  participant L as cacheRoot/ports/PORT.lock
  participant B as run B
  A->>L: withPort: BEGIN EXCLUSIVE
  B->>L: withPort: busy, tries again
  A->>A: startDevServer, check, stop
  A->>L: close
  B->>L: BEGIN EXCLUSIVE
  B->>B: startDevServer, check, stop
```

Run B waits instead of taking a picture of run A's app. The lock is a transaction on an empty SQLite file, so the system frees it when the process dies. `factory kill` ends the wait, and so does the run's own time limit, as `timeout`: the wait counts toward that limit, but not toward the explorer's own minutes. A program outside factory, or a run that waits for a [login](/reference/resume#a-login), can still hold the port. That is not waited for: the port check refuses it.

## Browser session

`openBrowserSession({ env, deps, spawner, driver, log, runId, stepId, url, dir, session? })` in `src/ports/browser-session.ts` starts headless Chrome through the `Spawner`, gives it a `processes` row so `factory kill` stops it, and returns `url`, `videoStartedAt`, `navigate`, `snapshot`, `click`, `type` and `close`. The [explorer](/reference/review#the-explorer) uses it.

```mermaid
flowchart TD
  open["openBrowserSession"] --> spawn["Spawner: Chrome with a profile of the run"]
  spawn --> connect["BrowserDriver.connect over CDP"]
  connect --> act["navigate, snapshot, click, type, press"]
  act --> close["close: trace.zip, video.webm, kill, remove profile"]
```

The diagram is the life of one session: the origin rule and the cleanup are in the session, and only `connect` and the page calls are in the driver.

- `snapshot` is the accessibility tree with refs such as `[ref=e2]`. `click`, `type` and `press` take such a ref, or an `elementName` such as `button "Edit" (2)`, and refuse anything else. `press` focuses the element and presses one of `KEYS`, without a modifier.
- A new snapshot gives an element whose name changed a new ref, such as a button that says "Hide" after "Show". `snapshot(keep)` takes the refs of the snapshot before that must still work. An element that left the page fails at once.
- `elementName({ role, name, nth })` stands for an element that need not be on the page when the snapshot is taken. The name must match whole, `nth` counts from 1, and the page has 3 s to show the element. Several matches without an `nth` are refused, so the wrong one is not used. It looks in the main frame only; an element in an iframe needs a ref.
- Only the origin of `url` (`ui.url`) is allowed. A top-level navigation elsewhere is blocked, and after every action the main frame URL is checked again, because a server redirect gets past the block. Both are `ui_navigation_refused`, which names the origin and path only, and the snapshot of a foreign page is never returned.
- A frame of another origin is stopped without a refusal; `about:`, `data:` and `blob:` frames load. A frame whose server redirects to another origin still gets through, so its content can be in the snapshot of the page and its elements can be clicked. Images, scripts and other requests are not blocked.
- A new tab is closed and its URL is opened in the one page, so a POST body and `window.opener` are lost. A tab that ends on another origin is refused like a link. Dialogs (`alert`, `confirm`, `beforeunload`) are accepted.
- A page that does not load is `ui_action_failed`.
- `close` writes `trace.zip`, and `video.webm` when there is one, mode 0600, then stops Chrome and removes the profile. A Chrome that is dead, or does not write them within 15 s, does not stop the cleanup. A Chrome that cannot be attached to within 45 s is stopped too.
- `videoStartedAt` is the time by `Deps` at which the video begins, or null when nothing is recorded. A video begins at the first painted frame, so the driver paints the blank page once before the start page loads.
- The trace has screenshots and no DOM snapshots, because those store `Cookie` headers in the file.
- The profile is a folder under `<cacheRoot>/chrome/<runId>/`, so that [`stopRunProcesses`](/reference/kill#chrome-profiles) finds one that a crash left.
- `session` is a saved login to start with. Chrome starts without it when it refuses it.
- Without Playwright's ffmpeg, `close` reports `no video`. It also does when an outdated ffmpeg left no file. Factory never downloads it: run `npx playwright-core install ffmpeg` once in the factory checkout ([preflight](/reference/preflight#warnings) warns).

## Login window

`src/ports/login-window.ts` lets a person log in to the app under test. The explorer opens it, and `resumeRun` reads it before it stops the run's processes. See [A login](/reference/resume#a-login).

- `openLoginWindow({ env, deps, spawner, driver, log, runId, stepId, url })` starts a visible Chrome as a background process with a `processes` row. Its profile is `<cacheRoot>/chrome/<runId>/login`, mode 0700. Nothing records it, no origin is blocked, and nobody is attached while the person logs in. It opens the origin and path of `url`, because a query would show in `ps`. A window that does not start, for example without a display, is `ui_browser_failed`.
- `readLoginWindow({ env, deps, driver, runId, url })` attaches to that window from any later process, reads the login and lets go. It returns nothing when the window is gone. It keeps only the cookies that the host of `url` gets, session cookies included, and the localStorage of its origin. sessionStorage and IndexedDB are not read.
- `saveSession` and `readSavedSession` in `src/ports/saved-session.ts` keep one login per repo in `<cacheRoot>/sessions/<repo>.json`, mode 0600 in a 0700 folder. A missing or damaged file is no login.

Local programs of the same user can reach the debug port of the window while it is open.

## Secrets

Config stores where a secret lives (`secrets.<name>.env` or `.keychain`), never the value. See [Factory config](/reference/factory-config#secrets).

`resolveSecret({ env, platform, config, name })` in `src/config/resolve-secret.ts` is the only reader of those values:

- An `env` entry is read from the `env` object it is given, never from `process.env` directly.
- A `keychain` entry is read through `platform.keychain.get`. On Linux that call throws `secret_missing` and points at `env:`.
- A name that is not configured, or a value that is missing or empty, throws `secret_missing` (exit 2). The error names the secret and where it should live. It never holds a value.

`HOME` and `FACTORY_HOME` are not secrets. Paths still come from `resolveFactoryPaths(env)`.

## The static scan

A test in `test/ports/` scans every file in `src/`. Outside `src/ports/`, a file fails the scan when it:

- calls `gh`, `acli`, `security`, `pbcopy` or `pbpaste`, or starts a command string with them;
- spawns `agent`, `cursor-agent`, `opencode` or `copilot`.

Local `git` is allowed. So are the spawn sites that existed before this ticket: `src/config/load.ts`, `src/worktree/git.ts`, `src/worktree/install.ts`, `src/preflight/models.ts`, `src/probe/probe.ts`, `src/probe/runners.ts` and `src/cli/version-check.ts`. They stay as they are.

## Errors

| Code | Exit | When |
| --- | --- | --- |
| `unsupported_os` | 2 | `assertSupportedPlatform` on a system that is not macOS or Linux. |
| `secret_missing` | 2 | `resolveSecret` found no value, or Linux refused a `keychain:` ref. |
| `write_not_allowed` | 2 | A recording fake got a write that is not on its allow-list. |
| `ui_navigation_refused` | 1 | A browser session was asked to leave, or had left, the origin of `ui.url`. |
| `ui_action_failed` | 1 | A browser session could not act: not a ref, a ref that is gone, a page that did not load, or one that no longer answers. |
| `ui_browser_failed` | 1 | The Chrome of a browser session did not start or could not be attached to. |
| `spawn_failed` | 2 | The POSIX spawner could not start the command. |
| `clipboard_failed` | 2 | A clipboard tool exited with an error. |
| `code_host_missing` | 2 | `gh` could not be started (`ENOENT`). |
| `code_host_spawn_failed` | 2 | `gh` could not be started, and `error.code` was not `ENOENT`. |
| `code_host_unauthenticated` | 2 | `gh` exited 4 (not signed in). |
| `pull_request_not_found` | 2 | `gh` exited 1 while reading a pull request. |
| `code_host_failed` | 2 | `gh` exited with some other non-zero status. |
| `pull_request_unreadable` | 2 | `gh` exited 0 and the JSON was not that pull request. |
| `code_host_repo_invalid` | 2 | The repository was not `owner/name` or `host/owner/name`. `gh` was not started. |
| `pull_request_invalid` | 2 | The pull request number was not an integer of 1 or more. `gh` was not started. |
| `code_host_branch_refused` | 2 | `push` or `openDraftPr` on a branch that does not start with `factory/`. Nothing was started. |
| `draft_pr_unreadable` | 2 | `gh pr create` exited 0 and printed no pull request URL. |

## Deferred

The read, push and draft-open sides of the gh adapter are in [Code host](#code-host). Still deferred: gh comment, merge and approve, the pixel-diff and region-judge ports, and moving git, install, preflight, probe and version-check onto `Spawner`. The production install runner is `runShellCommand` in `src/ports/shell-command.ts`; `installWorktree` still takes `run` from the caller. The production gate runner comes from `createGateCommandRunner` in that same file. It calls `onStart({ pid, startTime })` once the command runs, and `runRecorded` in `src/gates/gate.ts` uses that to keep a `processes` row while the command runs. The spawner and the gate runner both register their child with `trackGroup` in `src/ports/live-groups.ts`, which is the list that a [Ctrl-C](/reference/kill#ctrl-c) kills. `runBuild` takes `gateRun` from the caller, the same way install takes `run`. File `chmod` also stays outside `Platform`.
