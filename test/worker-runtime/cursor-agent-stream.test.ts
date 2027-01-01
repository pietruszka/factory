import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createCursorAgentRuntime } from '../../src/adapters/cursor-agent.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import { createRunFolder } from '../../src/run-folder/create.js';
import { openConversation } from '../../src/run-folder/conversation.js';
import { runSteps } from '../../src/run-state/step-runner.js';
import { cleanupRunStateTest, runStateFixture, stepSpec } from '../support/run-state.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { runtimeSandbox, stepRequest } from '../support/worker-runtime.js';

afterEach(cleanupRunStateTest);

const RESULT = '{"type":"result","subtype":"success","is_error":false,"result":"PROBE_OK","session_id":"ses_1","usage":{"inputTokens":3,"outputTokens":1}}';

const FIVE = [
  '{"type":"system","subtype":"init"}',
  '{"type":"assistant","message":{"content":[{"type":"text","text":"hello"}]}}',
  '{"type":"tool_call","subtype":"started","call_id":"c1","tool_call":{"readToolCall":{"args":{}}}}',
  '{"type":"tool_call","subtype":"completed","call_id":"c1","tool_call":{"readToolCall":{"result":{"success":{"content":"file"}}}}}',
  RESULT,
].join('\n') + '\n';

function runtimeOf(spawner: ReturnType<typeof createFakeSpawner>, start = 0) {
  const sandbox = runtimeSandbox();
  const deps = createFakeDeps({ start });
  const runtime = createCursorAgentRuntime({ spawner, processTable: createFakeProcessTable(), deps });
  return { sandbox, deps, runtime };
}

describe('cursor-agent stream-json', () => {
  test('a write role starts agent with stream-json and --always-approve', async () => {
    const spawner = createFakeSpawner();
    const { sandbox, runtime } = runtimeOf(spawner);

    await runtime.start(stepRequest(sandbox.worktree, { model: 'model-a', prompt: 'Do the step.' })).result;

    expect(spawner.requests[0]?.args).toEqual([
      '-p',
      '--trust',
      '--always-approve',
      '--no-wait-for-background',
      '--output-format',
      'stream-json',
      '--model',
      'model-a',
      'Do the step.',
    ]);
  });

  test('a read-only start contains stream-json and ask, and not --always-approve', async () => {
    const spawner = createFakeSpawner();
    const { sandbox, runtime } = runtimeOf(spawner);

    await runtime.start(stepRequest(sandbox.worktree, { readOnly: true, model: 'model-a', prompt: 'Do the step.' })).result;

    const args = spawner.requests[0]?.args ?? [];
    expect(args).toContain('stream-json');
    expect(args).toContain('ask');
    expect(args).not.toContain('--always-approve');
  });

  test('the last result line is the StepResult, and a lone result line still is', async () => {
    const streamed = createFakeSpawner({ reply: () => ({ stdout: FIVE }) });
    const alone = createFakeSpawner({ reply: () => ({ stdout: `${RESULT}\n` }) });
    const first = runtimeOf(streamed);
    const second = runtimeOf(alone);

    const streamedResult = await first.runtime.start(stepRequest(first.sandbox.worktree)).result;
    const aloneResult = await second.runtime.start(stepRequest(second.sandbox.worktree)).result;

    expect(streamedResult.exitReason).toBe('ok');
    expect(streamedResult.rawText).toBe('PROBE_OK');
    expect(streamedResult.sessionId).toBe('ses_1');
    expect(streamedResult.usage).toEqual({ inputTokens: 3, outputTokens: 1 });
    expect(aloneResult.rawText).toBe('PROBE_OK');
    expect(aloneResult.sessionId).toBe('ses_1');
  });

  test('exit 0 and a non-JSON line and no result is malformed', async () => {
    const spawner = createFakeSpawner({ reply: () => ({ stdout: 'not-json\n' }) });
    const { sandbox, runtime } = runtimeOf(spawner);

    const result = await runtime.start(stepRequest(sandbox.worktree)).result;

    expect(result.exitReason).toBe('malformed');
  });

  test('an open child writes the line before finish, then the result and the exit record', async () => {
    const spawner = createFakeSpawner({ open: true });
    const { sandbox, deps, runtime } = runtimeOf(spawner);
    createRunFolder({ env: sandbox.env, repo: 'example-frontend', ticket: 'FE-123' });
    const log = openConversation({ env: sandbox.env, repo: 'example-frontend', ticket: 'FE-123', runId: 'run-1', step: 'build', deps });
    const running = runtime.start(stepRequest(sandbox.worktree, { tap: log.tap }));
    const child = spawner.openChildren[0];
    if (child === undefined) throw new Error('open child missing');

    child.push('stdout', '{"type":"assistant","text":"hello"}\n');
    expect(readFileSync(log.path, 'utf8')).toContain('hello');

    child.push('stdout', `${RESULT}\n`);
    child.finish({ code: 0 });
    const result = await running.result;

    const text = readFileSync(log.path, 'utf8');
    expect(result.exitReason).toBe('ok');
    expect(result.rawText).toBe('PROBE_OK');
    expect(text).toContain('PROBE_OK');
    expect(text).toContain('"kind":"exit"');
  });

  test('finish after kill leaves both lines and stopped killed, and a timeout stays timeout', async () => {
    const killedSpawner = createFakeSpawner({ open: true });
    const killed = runtimeOf(killedSpawner);
    createRunFolder({ env: killed.sandbox.env, repo: 'example-frontend', ticket: 'FE-123' });
    const killedLog = openConversation({
      env: killed.sandbox.env,
      repo: 'example-frontend',
      ticket: 'FE-123',
      runId: 'run-1',
      step: 'build',
      deps: killed.deps,
    });
    const killedRun = killed.runtime.start(stepRequest(killed.sandbox.worktree, { tap: killedLog.tap }));
    const killedChild = killedSpawner.openChildren[0];
    if (killedChild === undefined) throw new Error('open child missing');
    killedChild.push('stdout', 'one\n');
    killedChild.push('stdout', 'two\n');
    await killedRun.kill();
    killedChild.finish({ code: null, signal: 'SIGKILL' });
    await killedRun.result;
    const killedText = readFileSync(killedLog.path, 'utf8');
    expect(killedText).toContain('one');
    expect(killedText).toContain('two');
    expect(killedText).toContain('"stopped":"killed"');

    const timeoutSpawner = createFakeSpawner({ open: true });
    const timeout = runtimeOf(timeoutSpawner);
    createRunFolder({ env: timeout.sandbox.env, repo: 'example-frontend', ticket: 'FE-123' });
    const timeoutLog = openConversation({
      env: timeout.sandbox.env,
      repo: 'example-frontend',
      ticket: 'FE-123',
      runId: 'run-1',
      step: 'build',
      deps: timeout.deps,
    });
    const timeoutRun = timeout.runtime.start(stepRequest(timeout.sandbox.worktree, { tap: timeoutLog.tap, timeoutMs: 1000 }));
    await new Promise((resolve) => setImmediate(resolve));
    const timeoutChild = timeoutSpawner.openChildren[0];
    if (timeoutChild === undefined) throw new Error('open child missing');
    timeoutChild.push('stdout', 'kept\n');
    timeout.deps.advance(1000);
    timeoutChild.finish({ code: null, signal: 'SIGKILL' });
    const timeoutResult = await timeoutRun.result;

    expect(timeoutResult.exitReason).toBe('timeout');
    expect(readFileSync(timeoutLog.path, 'utf8')).toContain('kept');
    expect(readFileSync(timeoutLog.path, 'utf8')).toContain('"stopped":"timeout"');
  });

  test('runSteps records a cursor-agent conversation and does not record a fake-worker one', async () => {
    const cursor = runStateFixture();
    mkdirSync(cursor.worktree, { recursive: true });
    cursor.arrange('building');
    const spawner = createFakeSpawner({ reply: () => ({ stdout: `${RESULT}\n` }) });
    const cursorRuntime = createCursorAgentRuntime({
      spawner,
      processTable: createFakeProcessTable(),
      deps: cursor.context.deps,
    });
    await runSteps({
      run: cursor.run,
      runtime: cursorRuntime,
      phase: 'building',
      cwd: cursor.worktree,
      steps: [stepSpec('build', { prompt: 'Do the build step.' })],
    });
    const captured = readFileSync(join(cursor.runFolder, 'runs', 'run-1', 'conversations', 'build.ndjson'), 'utf8');
    expect(captured).toContain('Do the build step.');
    expect(captured).toContain('PROBE_OK');
    expect(captured).toContain('"kind":"exit"');

    const fake = runStateFixture();
    mkdirSync(fake.worktree, { recursive: true });
    fake.arrange('building');
    const worker = fake.scenarioRuntime('session-id');
    await runSteps({
      run: fake.run,
      runtime: worker.runtime,
      phase: 'building',
      cwd: fake.worktree,
      steps: [stepSpec('build')],
    });
    expect(existsSync(join(fake.runFolder, 'runs', 'run-1', 'conversations'))).toBe(false);
  });
});
