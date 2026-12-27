import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'vitest';

import { liveM3Exit, liveOrigin, type LiveM3ExitOptions } from '../../scripts/live-m3-exit.js';
import { gradeM3Pass, renderM3ExitReport, type M3Pass, type PlantedDefect } from '../../src/cost/m3-exit-report.js';
import { createDevHome } from '../../src/dev/home.js';
import { Budget } from '../../src/dev/live-guard.js';
import type { EventPayload } from '../../src/event-log/payloads.js';
import { openEventLog, openEventLogReadOnly } from '../../src/event-log/open.js';
import { unpackTodoSandbox } from '../../src/sandbox/todo-sandbox.js';
import { cleanupEventLogTest, eventLogSandbox, runInput, track } from '../support/event-log.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { git } from '../support/work-repo.js';

afterEach(cleanupEventLogTest);

const REPORT = `# M3 exit report (FAC-134)

## Flow E: the bug task

Limits: under 6.00 USD and 45 minutes.

| Pass | Run | Cost USD | Duration ms | Status | Draft PR | Hidden test | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | run_e1 | 1.25 | 600000 | passed | 41 | passed | pass |
| 2 | run_e2 | 2.50 | 900000 | passed | 42 | failed | failed: hidden test failed |
| 3 | run_e3 | 6.00 | 2700000 | budget | none | failed | failed: status budget, cost not under 6.00 USD, duration not under 45 minutes, no draft PR, hidden test failed |

1 of 3 passed.

## Flow F: the review task

Limits: under 2.00 USD and 15 minutes.

| Pass | Run | Cost USD | Duration ms | Status | Defects caught | Verdict | Host calls | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | run_f1 | 0.50 | 120000 | passed | 2/2 | changes_requested | 0 | pass |
| 2 | run_f2 | 0.75 | 180000 | passed | 1/2 | changes_requested | 0 | failed: missed defect-b |
| 3 | run_f3 | 0.25 | 60000 | passed | 0/2 | approve | 1 | failed: missed defect-a, defect-b, false approve, reached a host: gh pr comment 1 |

1 of 3 passed.
`;

const DEFECTS: PlantedDefect[] = [
  { id: 'defect-a', file: 'src/a.ts', line: 10, end_line: 12 },
  { id: 'defect-b', file: 'src/b.ts', line: 5, end_line: 5 },
];

type Decided = EventPayload<'review_filter'>['findings'][number];
const finding = (file: string, line: number, decision: Decided['decision'] = 'keep'): Decided => ({
  severity: 'blocking',
  file,
  line,
  text: 'Wrong.',
  decision,
  reason: 'Checked.',
});

function scriptedLog() {
  const sb = eventLogSandbox();
  const log = track(openEventLog({ env: sb.env, deps: createFakeDeps({ start: 1700000000000 }) }));
  const reader = track(openEventLogReadOnly({ env: sb.env }));
  const add = (runId: string, flow: 'E' | 'F', status: 'passed' | 'budget', endedAt: string, cost: number): void => {
    log.insertRun(runInput({ run_id: runId, flow, status, started_at: '2023-11-14T22:00:00.000Z', ended_at: endedAt }));
    log.appendEvent({ run_id: runId, type: 'usage', cost_usd: cost });
  };
  return {
    reader,
    bug: (runId: string, status: 'passed' | 'budget', endedAt: string, cost: number, draft?: number): void => {
      add(runId, 'E', status, endedAt, cost);
      if (draft !== undefined) log.appendEvent({ run_id: runId, type: 'draft_pr', payload: { number: draft } });
    },
    review: (runId: string, endedAt: string, cost: number, outcome: 'approve' | 'changes_requested', findings: Decided[]): void => {
      add(runId, 'F', 'passed', endedAt, cost);
      log.appendEvent({ run_id: runId, type: 'review', payload: { verdict: outcome, outcome, problems: [] } });
      log.appendEvent({ run_id: runId, type: 'review_filter', payload: { findings } });
    },
  };
}

describe('the M3 grade and report', () => {
  test('a scripted log of three runs per flow gives cost, duration, status and defects caught', () => {
    const { reader, bug, review } = scriptedLog();
    bug('run_e1', 'passed', '2023-11-14T22:10:00.000Z', 1.25, 41);
    bug('run_e2', 'passed', '2023-11-14T22:15:00.000Z', 2.5, 42);
    bug('run_e3', 'budget', '2023-11-14T22:45:00.000Z', 6);
    review('run_f1', '2023-11-14T22:02:00.000Z', 0.5, 'changes_requested', [finding('src/a.ts', 12), finding('src/b.ts', 5)]);
    review('run_f2', '2023-11-14T22:03:00.000Z', 0.75, 'changes_requested', [finding('src/a.ts', 10), finding('src/b.ts', 6)]);
    review('run_f3', '2023-11-14T22:01:00.000Z', 0.25, 'approve', []);

    const reviewed = (runId: string, outsideCalls: string[] = []) => gradeM3Pass(reader, runId, { flow: 'F', defects: DEFECTS, outsideCalls });
    expect(
      renderM3ExitReport([
        gradeM3Pass(reader, 'run_e1', { flow: 'E', hiddenTest: true }),
        gradeM3Pass(reader, 'run_e2', { flow: 'E', hiddenTest: false }),
        gradeM3Pass(reader, 'run_e3', { flow: 'E', hiddenTest: false }),
        reviewed('run_f1'),
        reviewed('run_f2'),
        reviewed('run_f3', ['gh pr comment 1']),
      ]),
    ).toBe(REPORT);
  });

  test('only a kept finding in the same file and range catches a defect', () => {
    const { reader, review } = scriptedLog();
    review('run_f1', '2023-11-14T22:02:00.000Z', 0.5, 'changes_requested', [
      finding('src/a.ts', 11, 'low_confidence'),
      finding('src/a.ts', 11, 'drop'),
      finding('src/a.ts', 9),
      finding('src/a.ts', 13),
      finding('src/b.ts', 11),
      finding('src/b.ts', 5),
    ]);

    expect(gradeM3Pass(reader, 'run_f1', { flow: 'F', defects: DEFECTS, outsideCalls: [] }).failures).toEqual(['missed defect-a']);
  });

  test('an approve is a false approve even when every defect was found', () => {
    const { reader, review } = scriptedLog();
    review('run_f1', '2023-11-14T22:02:00.000Z', 0.5, 'approve', [finding('src/a.ts', 10), finding('src/b.ts', 5)]);

    expect(gradeM3Pass(reader, 'run_f1', { flow: 'F', defects: DEFECTS, outsideCalls: [] }).failures).toEqual(['false approve']);
  });
});

const RATE = '\n    inputPer1M: 1\n    outputPer1M: 1\n    cacheReadPer1M: 1\n    cacheWritePer1M: 1\n';

/** A live script on a throwaway home whose four roles use `model-a`, with every pass scripted. */
async function script(options: { live?: boolean; rate?: boolean; budget?: number; ready?: () => void; failing?: string } = {}) {
  const sb = eventLogSandbox();
  createDevHome(sb.home, sb.env);
  const roles = ['planner', 'builder', 'reviewer', 'filter'].map((role) => `  ${role}:\n    model: model-a\n`).join('');
  writeFileSync(join(sb.home, 'config.yaml'), `version: 1\nmodels:\n${roles}rate_table:\n  ${options.rate === false ? 'model-b' : 'model-a'}:${RATE}`);
  const started: string[] = [];
  let printed = '';
  const runPass: LiveM3ExitOptions['runPass'] = (flow, index) => {
    const name = `${flow}${index + 1}`;
    started.push(name);
    const pass: M3Pass = { flow, spent: 1, failures: name === options.failing ? ['status timeout'] : [], cells: [name] };
    return Promise.resolve(pass);
  };
  const result = await liveM3Exit({
    env: options.live === false ? sb.env : { ...sb.env, FACTORY_LIVE: '1' },
    budget: new Budget(options.budget ?? 24),
    ready: options.ready ?? (() => undefined),
    runPass,
    stdout: (text) => {
      printed += text;
    },
  }).catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
  return { result, started, printed };
}

describe('the opt-in M3 exit script', () => {
  test('refuses without FACTORY_LIVE=1, without a rate and without an origin, before any pass starts', async () => {
    expect(await script({ live: false })).toEqual({ result: 'FACTORY_LIVE=1 is required for live runs.', started: [], printed: '' });
    expect(await script({ rate: false })).toEqual({
      result: 'The planner model (model-a) has no numeric rate in the throwaway home rate_table.',
      started: [],
      printed: '',
    });
    const ready = () => {
      throw new Error('No origin.');
    };
    expect(await script({ ready })).toEqual({ result: 'No origin.', started: [], printed: '' });
  });

  test('takes only an origin whose main is the main of the sample', () => {
    const { home, env } = eventLogSandbox();
    createDevHome(home, env);
    const { path } = unpackTodoSandbox({ env, sample: 'todo-v1' });
    const withOrigin = { ...env, FACTORY_LIVE_ORIGIN: path };
    expect(() => liveOrigin(env)).toThrow('Set FACTORY_LIVE_ORIGIN to the URL of a private sandbox repo.');
    expect(liveOrigin(withOrigin)).toBe(path);

    git(path, 'branch', '--force', 'main', 'todo-v0');
    expect(() => liveOrigin(withOrigin)).toThrow("main of FACTORY_LIVE_ORIGIN is not the sample's main (e1b96f46d6aadeb7a9150d740c565911fb5007e3).");
  });

  test('runs each flow three times and exits 0 when all six pass', async () => {
    const { result, started } = await script();
    expect(result).toBe(0);
    expect(started).toEqual(['E1', 'E2', 'E3', 'F1', 'F2', 'F3']);
  });

  test('a failed pass stops its own flow only, and the script exits 1', async () => {
    const { result, started, printed } = await script({ failing: 'E2' });
    expect(result).toBe(1);
    expect(started).toEqual(['E1', 'E2', 'F1', 'F2', 'F3']);
    expect(printed).toContain('| 2 | E2 | failed: status timeout |');
  });

  test('a reached budget starts no further pass and still prints the report', async () => {
    const { result, started, printed } = await script({ budget: 2 });
    expect(result).toBe('Budget exceeded: total 2.00 reached cap 2.00.');
    expect(started).toEqual(['E1', 'E2']);
    expect(printed).toContain('| 2 | E2 | pass |');
  });
});
