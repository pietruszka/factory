import { afterEach, describe, expect, test } from 'vitest';

import { createCursorAgentRuntime } from '../../src/adapters/cursor-agent.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import type { StepRequest } from '../../src/worker-runtime/types.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { cleanupTempHomes } from '../support/temp-home.js';
import { runtimeSandbox, stepRequest } from '../support/worker-runtime.js';

afterEach(cleanupTempHomes);

const WRITE_PROMPT = 'Do the step.';
const WRITE_MODEL = 'model-a';

/** Starts one Cursor agent step with a fake Spawner and returns the program arguments it was given. */
async function argsOf(overrides: Partial<StepRequest>): Promise<readonly string[]> {
  const sandbox = runtimeSandbox();
  const spawner = createFakeSpawner();
  const runtime = createCursorAgentRuntime({
    spawner,
    processTable: createFakeProcessTable(),
    deps: createFakeDeps({ start: 1000 }),
  });

  await runtime.start(stepRequest(sandbox.worktree, overrides)).result;

  expect(spawner.requests).toHaveLength(1);
  expect(spawner.requests[0]?.command).toBe('agent');
  return spawner.requests[0]?.args ?? [];
}

describe('Cursor agent auto-approves write roles only', () => {
  test('a write role starts agent with --always-approve right after --trust', async () => {
    const withoutResume = await argsOf({ readOnly: false, model: WRITE_MODEL, prompt: WRITE_PROMPT });
    const withResume = await argsOf({
      readOnly: false,
      model: WRITE_MODEL,
      prompt: WRITE_PROMPT,
      resumeSessionId: 'ses_example_1',
    });

    expect(withoutResume).toEqual(['-p', '--trust', '--always-approve', '--no-wait-for-background', '--output-format', 'stream-json', '--model', 'model-a', 'Do the step.']);
    expect(withResume).toEqual([
      '-p',
      '--trust',
      '--always-approve',
      '--no-wait-for-background',
      '--output-format',
      'stream-json',
      '--model',
      'model-a',
      '--resume',
      'ses_example_1',
      'Do the step.',
    ]);
  });

  test('a read-only reviewer start does not contain --always-approve', async () => {
    const withoutResume = await argsOf({ readOnly: true, role: 'reviewer', model: WRITE_MODEL, prompt: WRITE_PROMPT });
    const withResume = await argsOf({
      readOnly: true,
      role: 'reviewer',
      model: WRITE_MODEL,
      prompt: WRITE_PROMPT,
      resumeSessionId: 'ses_example_1',
    });

    for (const args of [withoutResume, withResume]) {
      expect(args).not.toContain('--always-approve');
      expect(args).toContain('--no-wait-for-background');
      expect(args).not.toContain('--force');
      expect(args).not.toContain('--yolo');
      expect(args).toContain('--mode');
      expect(args).toContain('ask');
    }
  });
});
