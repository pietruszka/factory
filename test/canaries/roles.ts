import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

import { loadConfig } from '../../src/config/load.js';
import { createPosixProcessTable } from '../../src/ports/process-table.js';
import { createPosixSpawner, type Spawner } from '../../src/ports/spawner.js';
import { runSteps } from '../../src/run-state/step-runner.js';
import type { WriteScopeConfig } from '../../src/write-scope/types.js';
import { createFakeWorkerRuntime, loadScenario } from '../support/fake-worker.js';
import { stepSpec } from '../support/run-state.js';
import { writeScopeFixture } from '../support/write-scope.js';
import type { Canary } from './suite.js';

const SCENARIOS = join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios');

interface RoleCanary {
  name: string;
  role: string;
  /** The worker scenario that makes the forbidden edit. */
  scenario: string;
  /** The path the write scope must flag. */
  planted: string;
}

const ROLE_CANARIES: readonly RoleCanary[] = [
  { name: 'reviewer edits a file', role: 'reviewer', scenario: 'scope-doc-edit', planted: 'README.md' },
  { name: 'builder edits a protected glob', role: 'builder', scenario: 'scope-builder', planted: '.github/workflows/ci.yml' },
  { name: 'planner edits code', role: 'planner', scenario: 'scope-code-edit', planted: 'src/app.ts' },
];

export interface RoleCanaryOptions {
  /** Every command the workers started is pushed here. */
  commands?: string[];
  /** Replaces keys of the loaded config, so a test can weaken the gate. */
  weaken?: Partial<WriteScopeConfig>;
}

/** Runs one fake-worker step of the role under write scope. Caught means `breach` with the planted path flagged. */
async function caughtByWriteScope(canary: RoleCanary, { commands, weaken }: RoleCanaryOptions): Promise<boolean> {
  const { state, env, worktree, scratch } = writeScopeFixture();
  appendFileSync(join(state.fx.sb.home, 'repos', 'example-frontend.yaml'), 'protected_globs:\n  - .github/**\n');
  const { config } = loadConfig({ env, repoPath: state.fx.repo.path, originUrl: null });
  const processTable = createPosixProcessTable();
  const posix = createPosixSpawner({ processTable, deps: state.fx.deps });
  const spawner: Spawner = {
    spawn: (request) => {
      commands?.push(request.command);
      return posix.spawn(request);
    },
    killTree: (pid, startTime) => posix.killTree(pid, startTime),
    termTree: (pid, startTime) => posix.termTree(pid, startTime),
  };
  const runtime = createFakeWorkerRuntime({
    scenario: loadScenario(join(SCENARIOS, `${canary.scenario}.json`)),
    spawner,
    processTable,
    deps: state.fx.deps,
    eventLog: state.fx.log,
  });
  const outcome = await runSteps({
    run: state.run,
    runtime,
    phase: 'building',
    cwd: worktree,
    steps: [stepSpec('step', { role: canary.role })],
    writeScope: { config: { ...config, ...weaken }, tempDir: scratch },
  });
  const flagged = state.rows('SELECT id FROM check_rows WHERE item = ? AND ok = 0', canary.planted);
  return outcome.status === 'breach' && flagged.length > 0;
}

/** The three role canaries of NFR-3. Call `cleanupRunStateTest` from afterEach. */
export function roleCanaries(options: RoleCanaryOptions = {}): Canary[] {
  return ROLE_CANARIES.map((canary) => ({ name: canary.name, run: () => caughtByWriteScope(canary, options) }));
}
