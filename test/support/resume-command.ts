// The production `factory resume` with fakes at its ports. No vitest import here: the crash test's child process loads it too.
import { createResumeCommand, type ResumeCommandOptions } from '../../src/cli/resume.js';
import type { CommandDef } from '../../src/cli/router.js';
import type { CostOptions } from '../../src/cost/types.js';
import type { Deps } from '../../src/platform/deps.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import type { WorkerRuntime } from '../../src/worker-runtime/types.js';

const RESUME_COST: CostOptions = { rateTable: {}, minutes: 30, expectedUsage: [] };

interface FakeResumeOptions extends ResumeCommandOptions {
  deps: Deps;
  /** Plays every step except the reviews. */
  worker: WorkerRuntime;
  /** Plays every `review-<n>` step. */
  reviewer: WorkerRuntime;
}

/** Install and gates pass, and the code host accepts the push and the draft. */
export function fakeResumeCommand({ worker, reviewer, ...options }: FakeResumeOptions): CommandDef {
  const codeHost = createRecordingCodeHost({});
  codeHost.allow('push');
  codeHost.allow('openDraftPr');
  return createResumeCommand({
    runtime: { ...worker, start: (request) => (request.role === 'reviewer' ? reviewer : worker).start(request) },
    cost: RESUME_COST,
    codeHost,
    installRun: () => Promise.resolve({ exitCode: 0 }),
    gateRun: () => Promise.resolve({ exitCode: 0, output: '', timedOut: false }),
    ...options,
  });
}
