import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { runGate } from '../../src/gates/gate.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { applyRetention } from '../../src/retention/clean.js';
import { runSteps, type RunStepsOptions } from '../../src/run-state/step-runner.js';
import type { StepRequest } from '../../src/worker-runtime/types.js';
import {
  cleanupRunStateTest,
  runStateFixture,
  stepSpec,
  type InstrumentedRuntime,
  type RunStateFixture,
} from '../support/run-state.js';

afterEach(cleanupRunStateTest);

const ENV_SECRET = 'example-fake-secret-value-0001';
const PATTERN_SECRET = 'ghp_EXAMPLE_NOT_A_REAL_TOKEN';
const PROMPT = `Do the build step. Use the credential ${ENV_SECRET} to call the service. The log shows ${PATTERN_SECRET} in a header.`;
const REDACTED = 'Do the build step. Use the credential [REDACTED] to call the service. The log shows [REDACTED] in a header.';
const RETRY = `${REDACTED}\n\nYour previous reply could not be parsed: Unexpected token 'h', "this is not JSON {" is not valid JSON\nReply again with valid JSON only.`;

/** A run in `building` with an existing worktree folder, and the options for steps in that phase. */
function building(scenario: string, onStart?: (state: RunStateFixture, request: StepRequest) => void) {
  const state = runStateFixture();
  state.context.env.EXAMPLE_SERVICE_TOKEN = ENV_SECRET;
  mkdirSync(state.worktree, { recursive: true });
  state.arrange('building');
  const worker: InstrumentedRuntime = state.scenarioRuntime(scenario, (request) => onStart?.(state, request));
  const options = (steps: RunStepsOptions['steps']): RunStepsOptions => ({
    ...state.context,
    runtime: worker.runtime,
    runId: 'run-1',
    phase: 'building',
    cwd: state.worktree,
    steps,
  });
  return { state, worker, options };
}

function promptFile(state: RunStateFixture, name: string): string {
  return join(state.runFolder, 'prompts', name);
}

function expectPromptFile(state: RunStateFixture, name: string, body: string): void {
  const path = promptFile(state, name);
  expect(path.endsWith(join('runs', 'example-frontend', 'FE-123', 'prompts', name))).toBe(true);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(readFileSync(path, 'utf8')).toBe(body);
  expect(readFileSync(path, 'utf8')).not.toContain(ENV_SECRET);
  expect(readFileSync(path, 'utf8')).not.toContain(PATTERN_SECRET);
}

describe('runSteps saves the prompt it sends', () => {
  test('a step started by runSteps writes prompts/build.md mode 0600 with the redacted prompt before the worker starts', async () => {
    const seen: string[] = [];
    const { state, options } = building('session-id', (current) => {
      const path = promptFile(current, 'build.md');
      expect(path.endsWith(join('runs', 'example-frontend', 'FE-123', 'prompts', 'build.md'))).toBe(true);
      expect(statSync(path).mode & 0o777).toBe(0o600);
      seen.push(readFileSync(path, 'utf8'));
    });

    await runSteps(options([stepSpec('build', { prompt: PROMPT })]));

    expect(seen).toEqual([REDACTED]);
    expectPromptFile(state, 'build.md', REDACTED);
  });

  test('a second attempt writes prompts/build-2.md and leaves prompts/build.md unchanged', async () => {
    const { state, worker, options } = building('malformed-twice');

    await runSteps(options([stepSpec('build', { prompt: PROMPT, outputSchema: { type: 'object' } })]));

    expectPromptFile(state, 'build.md', REDACTED);
    expectPromptFile(state, 'build-2.md', RETRY);
    expect(readFileSync(promptFile(state, 'build.md'), 'utf8')).toBe(REDACTED);
    expect(worker.requests.map((request) => request.attempt)).toEqual([1, 2]);
  });

  test('an empty prompt and a gate command write no prompt file', async () => {
    const { state, worker, options } = building('session-id');
    const prompts = join(state.runFolder, 'prompts');

    await runGate({
      env: state.context.env,
      deps: state.fx.deps,
      log: state.fx.log,
      reader: state.fx.reader,
      repo: 'example-frontend',
      ticket: 'FE-123',
      runId: 'run-1',
      gate: 'lint',
      command: 'npm test',
      cwd: state.worktree,
      timeoutMs: 1000,
      run: async () => ({ exitCode: 0, output: 'ok\n', timedOut: false }),
    });

    expect(readFileSync(join(state.runFolder, 'evidence', 'gates', 'lint-1.log'), 'utf8')).toBe('ok\n');
    expect(readdirSync(prompts)).toEqual([]);

    await runSteps(options([stepSpec('write_tests', { prompt: '' })]));

    expect(worker.requests[0]?.prompt).toBe('');
    expect(readdirSync(prompts)).toEqual([]);

    await runSteps(options([stepSpec('review-1', { prompt: PROMPT })]));
    await runSteps(options([stepSpec('review-1', { prompt: 'A different review prompt.' })]));

    expect(readdirSync(prompts)).toEqual(['review-1.md']);
    expectPromptFile(state, 'review-1.md', REDACTED);
    expect(existsSync(promptFile(state, 'review-1-2.md'))).toBe(false);
  });

  test('a prompt file written by runSteps is deleted once the run ended more than 30 days ago', async () => {
    const { state, options } = building('session-id');
    const path = promptFile(state, 'build.md');

    await runSteps(options([stepSpec('build', { prompt: PROMPT })]));

    expectPromptFile(state, 'build.md', REDACTED);
    state.fx.log.updateRunStatus('run-1', 'passed', '2025-11-01T00:00:00.000Z');
    const result = await applyRetention({
      env: state.context.env,
      deps: state.fx.deps,
      log: state.fx.log,
      reader: state.fx.reader,
      codeHost: createRecordingCodeHost({}),
    });

    expect(existsSync(path)).toBe(false);
    expect(result.artifacts_deleted).toHaveLength(1);
    expect(result.artifacts_deleted[0]?.run_id).toBe('run-1');
    expect(result.artifacts_deleted[0]?.paths).toContain('prompts/build.md');
  });
});
