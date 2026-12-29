import type { StepRequest, StepResult } from '../../src/worker-runtime/types.js';
import type { InstrumentedRuntime, RunStateFixture } from './run-state.js';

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
