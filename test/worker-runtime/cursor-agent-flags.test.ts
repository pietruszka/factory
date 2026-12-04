import { afterEach, describe, expect, test } from 'vitest';

import { createCursorAgentRuntime } from '../../src/adapters/cursor-agent.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import type { StepRequest } from '../../src/worker-runtime/types.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { cleanupTempHomes } from '../support/temp-home.js';
import { runtimeSandbox, stepRequest } from '../support/worker-runtime.js';

afterEach(cleanupTempHomes);

const AUTO_APPROVE_FLAGS = ['--always-approve', '--force', '--yolo'] as const;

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

function expectNoAutoApprove(args: readonly string[]): void {
  expect(args.length).toBeGreaterThan(0);
  for (const flag of AUTO_APPROVE_FLAGS) {
    expect(args).not.toContain(flag);
  }
}

describe('Cursor agent does not auto-approve tool calls', () => {
  test('a write role does not pass an auto-approve flag', async () => {
    const withoutResume = await argsOf({ readOnly: false });
    const withResume = await argsOf({ readOnly: false, resumeSessionId: 'ses_example_1' });

    expectNoAutoApprove(withoutResume);
    expectNoAutoApprove(withResume);
    expect(withResume).toContain('ses_example_1');
  });

  test('a read-only role, including with a resume session id, does not pass an auto-approve flag', async () => {
    const withoutResume = await argsOf({ readOnly: true, role: 'reviewer' });
    const withResume = await argsOf({ readOnly: true, role: 'reviewer', resumeSessionId: 'ses_example_2' });

    expectNoAutoApprove(withoutResume);
    expectNoAutoApprove(withResume);
    expect(withoutResume).toContain('--mode');
    expect(withoutResume).toContain('ask');
    expect(withResume).toContain('ses_example_2');
  });
});
