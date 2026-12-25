import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createCursorAgentRuntime } from '../../src/adapters/cursor-agent.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import { runSteps } from '../../src/run-state/step-runner.js';
import { cleanupRunStateTest, runStateFixture, stepSpec } from '../support/run-state.js';

afterEach(cleanupRunStateTest);

const PNG_A = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const PNG_B = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const RESULT =
  '{"type":"result","subtype":"success","is_error":false,"result":"PROBE_OK","session_id":"ses_1","usage":{"inputTokens":3,"outputTokens":1}}';

function mcpLine(data: string): string {
  return JSON.stringify({
    type: 'tool_call',
    subtype: 'completed',
    call_id: 'c1',
    tool_call: {
      mcpToolCall: {
        args: { toolName: 'browser_take_screenshot', providerIdentifier: 'playwright' },
        result: { success: { content: [{ image: { data, mimeType: 'image/png' } }] } },
      },
    },
  });
}

describe('runSteps per-run step logs', () => {
  test('a second run of FE-123 leaves the first run prompt, conversation and screenshot bytes unchanged', async () => {
    const state = runStateFixture();
    mkdirSync(state.worktree, { recursive: true });
    state.arrange('building');
    const firstStdout = `${mcpLine(PNG_A)}\n${RESULT}\n`;
    const firstSpawner = createFakeSpawner({ reply: () => ({ stdout: firstStdout }) });
    await runSteps({
      run: state.run,
      runtime: createCursorAgentRuntime({
        spawner: firstSpawner,
        processTable: createFakeProcessTable(),
        deps: state.context.deps,
        eventLog: state.context.log,
      }),
      phase: 'building',
      cwd: state.worktree,
      steps: [stepSpec('build', { prompt: 'First run prompt.' })],
    });

    const firstRoot = join(state.runFolder, 'runs', 'run-1');
    const prompt = readFileSync(join(firstRoot, 'prompts', 'build.md'));
    const conversation = readFileSync(join(firstRoot, 'conversations', 'build.ndjson'));
    const shot = readFileSync(join(firstRoot, 'evidence', 'screenshots', 'build', '01.png'));

    state.fx.log.updateRunStatus('run-1', 'passed', '2026-01-01T11:00:00.000Z');
    state.fx.addRun({ run_id: 'run-2', status: 'building' });
    const secondWorktree = state.fx.expectedPath('FE-123', 'run-2');
    mkdirSync(secondWorktree, { recursive: true });
    const secondStdout = `${mcpLine(PNG_B)}\n${RESULT}\n`;
    const secondSpawner = createFakeSpawner({ reply: () => ({ stdout: secondStdout }) });
    await runSteps({
      run: state.session.getRun('run-2'),
      runtime: createCursorAgentRuntime({
        spawner: secondSpawner,
        processTable: createFakeProcessTable(),
        deps: state.context.deps,
        eventLog: state.context.log,
      }),
      phase: 'building',
      cwd: secondWorktree,
      steps: [stepSpec('build', { prompt: 'Second run prompt.' })],
    });

    expect(readFileSync(join(firstRoot, 'prompts', 'build.md'))).toEqual(prompt);
    expect(readFileSync(join(firstRoot, 'conversations', 'build.ndjson'))).toEqual(conversation);
    expect(readFileSync(join(firstRoot, 'evidence', 'screenshots', 'build', '01.png'))).toEqual(shot);
    expect(readFileSync(join(state.runFolder, 'runs', 'run-2', 'prompts', 'build.md'), 'utf8')).toContain('Second run prompt.');
    expect(readFileSync(join(state.runFolder, 'runs', 'run-2', 'evidence', 'screenshots', 'build', '01.png'))).toEqual(
      Buffer.from(PNG_B, 'base64'),
    );
  });
});
