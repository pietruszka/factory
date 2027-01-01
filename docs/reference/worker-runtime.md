---
title: Worker runtime (FAC-19)
description: The WorkerRuntime interface, how the Cursor agent and OpenCode adapters start their CLI through Spawner, the OpenCode no --auto rule, the scripted fake worker, the registry, process rows and what is deferred.
---

# Worker runtime (FAC-19)

A worker runtime runs one step of a run: it starts a model CLI in the run's worktree and returns a result. It is a library in `src/worker-runtime/`: there is no `factory` command for it. The step runner (a later ticket) drives it.

## Interface

```ts
interface WorkerRuntime {
  readonly id: RuntimeId; // 'cursor-agent' | 'opencode' | 'fake-worker' | `test-${string}`
  capabilities(): { resume: boolean; readOnly: boolean; structuredOutput: boolean };
  detectVersion(): Promise<string>;
  start(request: StepRequest): RunningStep;
}

interface RunningStep {
  events: AsyncIterable<StepEvent>; // { type: 'started', pid, command } then { type: 'output', text }
  result: Promise<StepResult>;
  kill(): Promise<void>; // Spawner.killTree: SIGKILL, children first
}
```

`StepRequest` has `runId`, `stepId`, `attempt`, `role`, `model`, `prompt`, `cwd`, `readOnly`, `timeoutMs`, `env`, and optional `resumeSessionId` and `outputSchema`. Allowed paths and budget are not adapter inputs.

`StepResult` is the runtime result:

| Field | Meaning |
| --- | --- |
| `exitReason` | `ok`, `timeout`, `exit_nonzero`, `malformed` or `killed` |
| `rawText` | The final text the CLI produced |
| `parsed`, `parseError` | Set by runtimes that parse JSON (the fake worker); the real adapters leave them to the core |
| `sessionId`, `usage` | Present when the CLI reported them |
| `durationMs` | `Deps.now()` at exit minus `Deps.now()` at start |
| `processes` | `{ pid, command }` of each child the step started |

This is not the L2 parser type in `src/adapters/step-result.ts`. `toRuntimeStepResult(parsed, { durationMs, processes })` maps the parser result into it: its `status` becomes `exitReason`, its `text` becomes `rawText`. `parseOpenCodeStepResult` is unchanged. `parseCursorAgentStepResult` appends a permission-refusal line from stdout or stderr onto that text when the line is not already in it.

## Adapters start the CLI through Spawner

`createCursorAgentRuntime` and `createOpenCodeRuntime` take `{ spawner, processTable, deps, eventLog? }`. They never call `spawn` or `exec`. Tests inject `createFakeSpawner`, so `npm test` never starts `agent`, `cursor-agent`, `opencode` or `copilot`.

| | Cursor agent | OpenCode |
| --- | --- | --- |
| Command | `agent -p --trust [--always-approve] --no-wait-for-background --output-format stream-json [--mode ask] --model <model> [--resume <id>] <prompt>` | `opencode run --format json [--agent plan] --model <model> [--session <id>] <prompt>` |
| `readOnly` | `--mode ask` | `--agent plan` |

`--always-approve` is only for a write role, and it sits immediately after `--trust`. `--mode ask` is only for a read-only role. `--resume` is only when there is a session id. The OpenCode brackets are the read-only agent and a resume session id.

### cwd and PWD

`cwd` of the child and `env.PWD` are both `request.cwd`, the run's worktree under the cache worktrees root (see [Worktrees](/reference/worktrees)). The OpenCode `cursor-acp/` bridge resolves relative tool paths against `PWD`, so `cwd` alone is not enough. `request.env` is added to the parent's environment for the child. The POSIX spawner forwards `SpawnRequest.env` and captures stdout and stderr (`SpawnedProcess.output`) so the parsers can run.

Adapters get the worktree path. They do not create worktrees or choose between `linked` and `standalone`. Which mode OpenCode needs is still open (D-39).

### OpenCode never gets --auto

OpenCode 2.x `--auto` auto-approves permissions. No OpenCode start passes it, for a write or a read-only role, with or without a resume session id. Tests check the program arguments.

### Cursor agent auto-approves write roles

A write role passes `--always-approve` immediately after `--trust`. A read-only role (reviewer, verifiers) keeps `--mode ask` and never passes `--always-approve`, `--force`, or `--yolo`. Write scope still snapshots the worktree and restores every path outside the step's scope. `--always-approve` also approves shell commands. Write scope does not undo a shell command's effects outside the worktree.

### Background work of the Cursor agent

Without `--no-wait-for-background` the `agent` CLI waits up to 10 minutes after the last turn for what the model left running, for example a dev server. Then it stops that work and exits with an error and no `result` line, so a finished step ends as `exit_nonzero` and its cost is lost. Every start passes the flag: the CLI stops background work when the turn ends, and its exit code does not change. `agent --help` does not list the flag. It is in the CLI's own guide (`docs/user-guide/14-headless-mode.md`), checked with version 2.0.31. An `agent` that does not know the flag fails at the start of the step.

### Refused tool calls

`permissionRefusal` reads the stdout and stderr factory already captured. The first line containing `permission required:` or `No one can approve this action in a non-interactive session` is a refusal. The step runner writes one `step_refusal` event for that step and attempt, with `tool`, `path`, and `reason`. A tool or path that is not in the line is null. When the step stops, the command message gains `The agent refused`. If neither stream has the line, nothing is recorded. The agent CLI's session store is not read.

```mermaid
flowchart TB
  S["step-runner startAttempt"] --> G["write-scope guard: snapshot worktree"]
  G --> A["cursor-agent.ts cursorAgentArgs"]
  A -->|"write role"| W["agent -p --trust --always-approve --no-wait-for-background --output-format stream-json --model M prompt"]
  A -->|"readOnly"| R["agent -p --trust --no-wait-for-background --output-format stream-json --mode ask --model M prompt"]
  W --> P["parseCursorAgentStepResult: stdout + stderr"]
  R --> P
  P --> D{"stderr or result has a permission refusal?"}
  D -->|"yes"| E["step_refusal event: step, attempt, tool, reason"]
  D -->|"no"| C["checkpoint step as today"]
  E --> C
  C --> K["write-scope guard: restore out-of-scope paths, log write_scope"]
  K --> N{"step stopped?"}
  N -->|"yes, refusal found"| M["message adds: agent refused Write plan.md: reason"]
  N -->|"no"| OK["continue pipeline"]
```

The diagram shows where `--always-approve` is added, only for a write role, and where a refusal is taken from the output factory already captured. `parseCursorAgentStepResult` reads the last stdout line whose `type` is `result`. When no line is a result, it still parses one pretty-printed result object. Usage stays on that terminal event. OpenCode stays `--format json`. A `StepRequest.tap`, set by the step runner for these two runtimes, receives each chunk and one close record. The probe runner stays `--output-format json`.

For a `build` step that tap also reads each stdout line for a browser MCP PNG. `openScreenshots` writes `runs/<runId>/evidence/screenshots/<stem>/<nn>.png` as the line arrives (`01.png`, then `02.png`) and appends `index.ndjson`. A `cursor-agent` build step is told to pass `take_screenshot` `filePath` as an absolute `.png` path inside a directory under the OS temp dir. The prompt says factory copies that directory (`FACTORY_SCREENSHOTS_DIR`) itself, and the child receives the path as `FACTORY_SCREENSHOTS_DIR`. Each complete stdout line, and the tap close, copies a real PNG from that directory through the same save. The inbox file stays until close. An unchanged inbox entry (same path, size, and mtime) is skipped. Identical PNG bytes, from the inbox or from inline base64, are stored once for that attempt. Close removes the temp directory. OpenCode keeps the caller's prompt and still saves an inline `image/png` data URL. A `fix` step does not. JPEG and a built-in read tool do not. The fake worker has no tap, so it writes no screenshot.

```mermaid
flowchart TB
  A["step-runner startAttempt"] --> B{"cursor-agent or opencode, stepId build?"}
  B -->|no| Z["runtime.start with no screenshot tap"]
  B -->|yes| C["openScreenshots mkdir os.tmpdir inbox mode 0700"]
  C --> D["cursor-agent only: prompt line and FACTORY_SCREENSHOTS_DIR"]
  D --> E["cli-runtime startStep SpawnRequest.onChunk"]
  E --> F["pngsInLine inline image/png, unchanged"]
  F --> G["scan inbox: skip seen path+size+mtime, realpath, PNG signature"]
  G --> H["save once per step-wide sha256: NN.png and index.ndjson"]
  E --> I["tap onClose: flush tail, scan, rm inbox"]
  I --> J["write-scope guard diffs the worktree cwd only"]
```

The diagram is the build-step path. Inline blocks and inbox files share one `save`. Inbox files stay until close, then the directory is removed. The write-scope snapshot never includes it, because it is not under the worktree. A write failure stays inside the screenshot tap.

### Timeout and kill

The step is killed with `Spawner.killTree` when `timeoutMs` passes (`exitReason: 'timeout'`) or when `kill()` is called (`'killed'`). `killTree` is always SIGKILL; a child that ignores SIGTERM is still killed. The polite stop and the wait-then-escalate path belong to [`factory kill`](/reference/kill), not to the runtime.

## Process rows

`Spawner.spawn` records each child in the `ProcessTable` with its pid, command and start time. When `eventLog` is given, the adapter also writes a `processes` row (`appendProcess` with `run_id` and `step` from the request) and ends it when the child exits (`endProcess`). Grandchildren do not get rows; `killTree` finds them with `ps`.

## Fake worker

`createFakeWorkerRuntime({ scenario, spawner, processTable, deps })` in `test/support/fake-worker.ts` has id `fake-worker`. It is not in any production registry. `loadScenario(path)` reads a JSON file from `test/fixtures/worker-scenarios/`. Its child is a small Node script (`test/support/fake-worker-child.mjs`) started through the `Spawner`, never a model CLI.

| Field | Behaviour |
| --- | --- |
| `edits` | Writes the files under the worktree |
| `final`, `final.malformedTimes` | Returns the JSON as text; the first N starts return text that is not JSON (`exitReason: 'malformed'`, `parseError` set) |
| `usage` | Reports usage; leave it out to report none |
| `sessionId` | Returns a session id |
| `exitCode` | Exits with it; non-zero gives `exit_nonzero` |
| `hang` | Runs until killed |
| `children` | Starts N grandchildren in the same process group |
| `ignoreSigterm` | Ignores SIGTERM. A test sends SIGTERM, sees the process alive, then calls `kill()` |
| `latchFile` | Waits until that file exists, then finishes |
| `readyFile` | Created once the child is set up, so a test knows when to act |

Edit, latch and ready paths must be relative and must not contain `..`; `loadScenario` throws otherwise. Hang, children, SIGTERM and latch tests use real children under a temp home. The child stops itself after two minutes if a test run is aborted.

`FACTORY_WORKER=fake:<file>` is not built; tests inject the fake runtime.

## Deferred

Not in this ticket: the run state machine, checkpoints, caps and the one bounded JSON retry, and the `cost_missing` normaliser (FAC-20); `factory kill` and stale-pid status (FAC-23); the Copilot CLI adapter; `FACTORY_WORKER` and `FACTORY_LIVE` selection; moving preflight, probe and version-check onto `Spawner`; settling the OpenCode worktree mode with a live run.
