import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createFakeBrowserDriver } from '../../src/ports/browser-session.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import { createFakeUiBrowser } from '../../src/ports/ui-browser.js';
import { loadConfig } from '../../src/config/load.js';
import { createOutcomeCommand } from '../../src/cli/outcome.js';
import { createReviseCommand } from '../../src/cli/revise.js';
import { runBuild } from '../../src/run/build.js';
import { writeSecureFile } from '../../src/run-folder/files.js';
import { transition } from '../../src/run-state/transition.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createWorktree } from '../../src/worktree/create.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { cleanupRunStateTest, injectApproval, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { pointEnvAt, resumeCli } from '../support/resume.js';
import { scopeConfig } from '../support/write-scope.js';

const PLAN =
  '---\nallowed_paths:\n  - src/**\ndeny_paths: []\nac_checks:\n  - ac: 1\n    manual: "Open the page."\nopen_questions: []\n---\n\n# Plan\n';
const PACK = '{"criteria":[{"ac":1,"text":"Example criterion"}],"protected_globs":[]}\n';
const COST = { rateTable: {}, minutes: 30, expectedUsage: [] };

let previousFactoryHome: string | undefined;
let previousHome: string | undefined;

beforeEach(() => {
  previousFactoryHome = process.env.FACTORY_HOME;
  previousHome = process.env.HOME;
});

afterEach(async () => {
  if (previousFactoryHome === undefined) delete process.env.FACTORY_HOME;
  else process.env.FACTORY_HOME = previousFactoryHome;
  if (previousHome === undefined) delete process.env.HOME;
  else process.env.HOME = previousHome;
  await cleanupRunStateTest();
});

function setup(): RunStateFixture {
  const state = runStateFixture();
  pointEnvAt(state);
  return state;
}

/** The old layout: `<worktreesRoot>/example-frontend/FE-123`, with no run-id segment. */
function legacyPath(state: RunStateFixture): string {
  return join(state.fx.worktreesRoot, 'example-frontend', 'FE-123');
}

const textOf = (run: CliRun): string => `${run.stdout}\n${run.stderr}`;

function leaveBuilding(state: RunStateFixture, path: string): void {
  createWorktree(state.fx.options({ path }));
  for (const phase of ['routing', 'planning', 'awaiting_approval', 'building'] as const) {
    transition(state.context, 'run-1', phase);
  }
  transition(state.context, 'run-1', 'killed');
}

describe('commands use the recorded worktree path', () => {
  test('resume, kill, abandon, revise, outcome and build use an old ticket path and not a run-id folder', async () => {
    const state = setup();
    const path = legacyPath(state);
    leaveBuilding(state, path);
    writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), PLAN);
    writeSecureFile(join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json'), PACK);
    injectApproval(state);
    const worker = state.scenarioRuntime('build-edit');

    const resumed = await resumeCli(state, ['FE-123', '--json'], worker);
    // There is no ticket.json, so the run stops at the pull request, after every step ran in the old path.
    expect(resumed.exitCode, resumed.stderr).toBe(1);
    expect(worker.requests[0]?.cwd).toBe(path);
    expect(textOf(resumed)).not.toContain('/FE-123/run-1');

    state.arrange('killed');
    const killed = await runCapture(['kill', 'FE-123', '--json'], { cwd: state.fx.repo.path });
    expect(killed.exitCode, killed.stderr).toBe(0);
    expect(textOf(killed)).toContain(path);
    expect(textOf(killed)).not.toContain('/FE-123/run-1');

    state.arrange('killed');
    const abandoned = await runCapture(['abandon', 'FE-123', '--json'], { cwd: state.fx.repo.path });
    expect(abandoned.exitCode, abandoned.stderr).toBe(0);
    expect(textOf(abandoned)).toContain(path);
    expect(textOf(abandoned)).not.toContain('/FE-123/run-1');

    const revising = setup();
    const revisedPath = legacyPath(revising);
    createWorktree(revising.fx.options({ path: revisedPath }));
    revising.arrange('awaiting_approval');
    writeFileSync(join(revising.runFolder, 'runs', 'run-1', 'plan.md'), PLAN);
    mkdirSync(join(revising.runFolder, 'runs', 'run-1', 'context'), { recursive: true });
    writeFileSync(join(revising.runFolder, 'runs', 'run-1', 'context', 'pack.json'), PACK);
    const planner = revising.scenarioRuntime('plan-revise');
    const tempDir = join(revising.fx.sb.tmp, 'scratch');
    mkdirSync(tempDir, { recursive: true });
    const revised = await runCapture(['revise', 'FE-123', '--changes', 'Rename the goal.', '--json'], {
      cwd: revising.fx.repo.path,
      commands: {
        revise: createReviseCommand({
          deps: revising.fx.deps,
          runtime: () => planner.runtime,
          model: 'test-model',
          writeScope: { config: scopeConfig(), tempDir },
          cost: COST,
        }),
      },
    });
    expect(revised.exitCode, revised.stderr).toBe(0);
    expect(planner.requests[0]?.cwd).toBe(revisedPath);
    expect(textOf(revised)).not.toContain('/FE-123/run-1');

    const reporting = setup();
    const reportedPath = legacyPath(reporting);
    createWorktree(reporting.fx.options({ path: reportedPath }));
    reporting.arrange('killed');
    const recorded = await runCapture(['outcome', 'FE-123', 'accepted', '--json'], {
      cwd: reporting.fx.repo.path,
      commands: { outcome: createOutcomeCommand({ deps: reporting.fx.deps }) },
    });
    expect(recorded.exitCode, recorded.stderr).toBe(0);
    expect(readFileSync(join(reporting.runFolder, 'runs', 'run-1', 'report.md'), 'utf8')).toContain(reportedPath);
    expect(readFileSync(join(reporting.runFolder, 'runs', 'run-1', 'report.md'), 'utf8')).not.toContain('/FE-123/run-1');

    const building = setup();
    const builtPath = legacyPath(building);
    createWorktree(building.fx.options({ path: builtPath }));
    building.arrange('awaiting_approval');
    writeSecureFile(join(building.runFolder, 'runs', 'run-1', 'plan.md'), PLAN);
    writeSecureFile(join(building.runFolder, 'runs', 'run-1', 'context', 'pack.json'), PACK);
    let cwd = '';
    await runBuild(building.run, {
      checkout: building.fx.repo.path,
      codeHost: createRecordingCodeHost({}),
      model: 'test-model',
      config: loadConfig({ env: building.fx.sb.env, repoPath: building.fx.repo.path }).config,
      installRun: (_command, options) => {
        cwd = options.cwd;
        return Promise.resolve({ exitCode: 1 });
      },
      gateRun: () => Promise.resolve({ exitCode: 0, output: '', timedOut: false }),
      ui: { spawner: createFakeSpawner(), browser: createFakeUiBrowser(), pages: createFakeBrowserDriver() },
    }).catch((error: unknown) => error);
    expect(cwd).toBe(builtPath);
    expect(cwd).not.toContain('/FE-123/run-1');
  });

  test('kill, abandon and outcome do not invent a path when no worktree was recorded', async () => {
    const state = setup();
    const killed = await runCapture(['kill', 'FE-123', '--json'], { cwd: state.fx.repo.path });
    expect(killed.exitCode, killed.stderr).toBe(0);
    expect(parseEnvelope(killed).message).toContain('No worktree was recorded');
    expect(textOf(killed)).not.toContain('/FE-123/run-1');

    state.arrange('killed');
    const abandoned = await runCapture(['abandon', 'FE-123', '--json'], { cwd: state.fx.repo.path });
    expect(abandoned.exitCode, abandoned.stderr).toBe(0);
    expect(parseEnvelope(abandoned).message).toContain('No worktree was recorded');
    expect(textOf(abandoned)).not.toContain('/FE-123/run-1');

    const reporting = setup();
    reporting.arrange('killed');
    const recorded = await runCapture(['outcome', 'FE-123', 'accepted', '--json'], {
      cwd: reporting.fx.repo.path,
      commands: { outcome: createOutcomeCommand({ deps: reporting.fx.deps }) },
    });
    expect(recorded.exitCode, recorded.stderr).toBe(0);
    expect(parseEnvelope(recorded).message).toContain('report.md was not rewritten');
    expect(textOf(recorded)).not.toContain('/FE-123/run-1');
  });
});
