import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { RunInput } from '../../src/event-log/open.js';
import type { BrowserDriver, PageDriver } from '../../src/ports/browser-session.js';
import { readExploreProgress } from '../../src/run/explore-progress.js';
import type { StepRequest, StepResult } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { runStateFixture, type InstrumentedRuntime, type RunStateFixture } from './run-state.js';

export const HOME = 'http://127.0.0.1:5173/';
export const UI = { dev_server: 'npm run dev', url: HOME, port: 5173, viewports: [], paths: ['src/**'] };

/** A run in `reviewing` whose worktree changed `src/app.ts`, and a scratch folder for the write scope. */
export function changedUiRun(run: Partial<RunInput> = {}): { state: RunStateFixture; tempDir: string } {
  const state = runStateFixture({ run });
  createWorktree(state.fx.options());
  writeFileSync(join(state.worktree, 'src', 'app.ts'), 'export const app = 2;\n');
  state.arrange('reviewing');
  const tempDir = join(state.fx.sb.tmp, 'scratch');
  mkdirSync(tempDir);
  return { state, tempDir };
}

/** `driver` with every opened page changed by `change`, which can also move the clock after the recording started. */
export function withPage(driver: BrowserDriver, change: (page: PageDriver) => Partial<PageDriver>): BrowserDriver {
  return {
    ...driver,
    connect: async (options) => {
      const page = await driver.connect(options);
      return { ...page, ...change(page) };
    },
  };
}

/** What `explore/steps.json` of the run holds, read the way the resume reads it. */
export function savedProgress(state: RunStateFixture) {
  const progress = readExploreProgress(join(state.runFolder, 'runs', 'run-1', 'explore', 'steps.json'));
  if (progress === undefined) throw new Error('steps.json is missing or damaged');
  return progress;
}

/** One reply of the explorer's model: its JSON, or what happens during the call and how it ends. */
export type ModelReply = object | ((state: RunStateFixture) => Partial<StepResult>);
export const seen = (...acs: number[]) => ({ actions: [], verdicts: acs.map((ac) => ({ ac, verdict: 'seen', note: '' })) });
export const click = (ref: string) => ({ actions: [{ action: 'click', ref }], verdicts: [] });

/** A runtime that gives `replies` in order and refuses one call more. `promptFiles` are the files that the prompts name. */
export function scriptedModel(state: RunStateFixture, replies: readonly ModelReply[], defaults: Partial<StepResult> = {}): InstrumentedRuntime & { promptFiles: string[] } {
  const left = [...replies];
  const requests: StepRequest[] = [];
  const promptFiles: string[] = [];
  return {
    requests,
    results: [],
    promptFiles,
    runtime: {
      id: 'fake-worker',
      capabilities: () => ({ resume: true, readOnly: true, structuredOutput: true }),
      detectVersion: () => Promise.resolve('0'),
      start: (request) => {
        requests.push(request);
        if (request.prompt.includes('\0')) throw new TypeError('a spawn refuses an argument with a NUL');
        promptFiles.push(/ at (.+\.md)\. It is outside the worktree\./.exec(request.prompt)?.[1] ?? 'no prompt file named');
        const reply = left.shift();
        if (reply === undefined) throw new Error('the model was called once more than scripted');
        const base: StepResult = { exitReason: 'ok', rawText: '', durationMs: 0, processes: [], usage: { inputTokens: 1000, outputTokens: 10 }, ...defaults };
        const result = typeof reply === 'function' ? { ...base, ...reply(state) } : { ...base, parsed: reply };
        return { events: (async function* () {})(), result: Promise.resolve(result), kill: () => Promise.resolve() };
      },
    },
  };
}
