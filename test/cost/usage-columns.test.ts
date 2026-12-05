import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'vitest';

import { parseCursorAgentStepResult } from '../../src/adapters/cursor-agent.js';
import { parseOpenCodeStepResult } from '../../src/adapters/opencode.js';
import { recordUsage } from '../../src/cost/enforce.js';
import { readListView } from '../../src/inspect/list-view.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { runSteps } from '../../src/run-state/step-runner.js';
import { toRuntimeStepResult } from '../../src/worker-runtime/map-result.js';
import { toRawStepInput } from '../support/raw-step-input.js';
import { cappedBuilding, costOptions, EXAMPLE_RATES } from '../support/cost.js';
import { cleanupRunStateTest, runStateFixture, stepSpec, type RunStateFixture } from '../support/run-state.js';

afterEach(cleanupRunStateTest);

const USAGE_SQL = `SELECT input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
       reasoning_tokens, context_used, context_window, cost_usd, usage_source
  FROM events WHERE run_id = 'run-1' AND type = 'usage'`;

const EMPTY = {
  input_tokens: null,
  output_tokens: null,
  cache_read_tokens: null,
  cache_write_tokens: null,
  reasoning_tokens: null,
  context_used: null,
  context_window: null,
};

function readCase(cli: string, name: string) {
  const path = join(import.meta.dirname, '..', 'fixtures', 'cli', cli, 'cases', `${name}.json`);
  return toRawStepInput((JSON.parse(readFileSync(path, 'utf8')) as { raw: Record<string, unknown> }).raw);
}

function stored(
  result: { usage?: unknown; costUsd?: number },
  expectedUsage: ReadonlyArray<'tokens' | 'cost'> = ['tokens'],
): RunStateFixture {
  const state = runStateFixture();
  recordUsage(
    state.context,
    costOptions({ rateTable: EXAMPLE_RATES, expectedUsage }),
    { runId: 'run-1', stepId: 'implement', attempt: 1, role: 'implementer', model: 'example-model' },
    { ...result, exitReason: 'ok' },
  );
  return state;
}

function usageRow(state: RunStateFixture): Record<string, unknown> {
  const rows = state.rows(USAGE_SQL);
  expect(rows).toHaveLength(1);
  return rows[0] ?? {};
}

async function tokensOf(state: RunStateFixture): Promise<string | undefined> {
  const body = await readListView({
    reader: state.context.reader,
    env: state.context.env,
    nowMs: 0,
    nowIso: '1970-01-01T00:00:00.000Z',
    processTable: createFakeProcessTable(),
  });
  return body.runs[0]?.tokens;
}

describe('reported token components on a priced usage event', () => {
  test('a priced usage event stores each reported component and leaves a missing one null', () => {
    const aliased = stored(
      {
        usage: {
          inputTokens: 10,
          input: 99,
          outputTokens: 4,
          cacheReadTokens: 2,
          cache: { read: 9, write: 1 },
          reasoningTokens: 3,
        },
        costUsd: 1.25,
      },
      ['cost'],
    );
    expect(usageRow(aliased)).toEqual({
      ...EMPTY,
      input_tokens: 10,
      output_tokens: 4,
      cache_read_tokens: 2,
      cache_write_tokens: 1,
      reasoning_tokens: 3,
      cost_usd: 1.25,
      usage_source: 'reported',
    });

    const partial = stored({ usage: { input: 10, output: 4 }, costUsd: 1.25 }, ['cost']);
    expect(usageRow(partial)).toEqual({
      ...EMPTY,
      input_tokens: 10,
      output_tokens: 4,
      cost_usd: 1.25,
      usage_source: 'reported',
    });

    const zeros = stored(
      {
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 },
        costUsd: 0,
      },
      ['cost'],
    );
    expect(usageRow(zeros)).toEqual({
      ...EMPTY,
      input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      reasoning_tokens: 0,
      cost_usd: 0,
      usage_source: 'reported',
    });

    const cursor = parseCursorAgentStepResult(readCase('cursor-agent', 'success'));
    const cursorState = stored({ usage: cursor.usage, costUsd: 1.25 }, ['cost']);
    expect(usageRow(cursorState)).toEqual({
      ...EMPTY,
      input_tokens: 13709,
      output_tokens: 7,
      cost_usd: 1.25,
      usage_source: 'reported',
    });

    const openCode = parseOpenCodeStepResult(readCase('opencode', 'success'));
    expect(openCode.usage).toEqual({ input: 7, output: 3 });
    const runtime = toRuntimeStepResult(openCode, { durationMs: 90, processes: [] });
    const openState = stored({ usage: runtime.usage, costUsd: runtime.costUsd }, ['cost']);
    expect(usageRow(openState)).toEqual({
      ...EMPTY,
      input_tokens: 7,
      output_tokens: 3,
      cost_usd: 0,
      usage_source: 'reported',
    });
  });

  test('a reported cost with no token counts stores null columns', async () => {
    const state = stored({ costUsd: 0.03 }, ['cost']);
    expect(usageRow(state)).toEqual({ ...EMPTY, cost_usd: 0.03, usage_source: 'reported' });
    expect(await tokensOf(state)).toBe('\u2013');
  });

  test('reasoning stays out of output_tokens while the dollar estimate folds it in', async () => {
    const state = stored(
      { usage: { inputTokens: 1000000, outputTokens: 1000000, reasoningTokens: 500000 } },
      ['tokens'],
    );
    expect(usageRow(state)).toEqual({
      ...EMPTY,
      input_tokens: 1000000,
      output_tokens: 1000000,
      reasoning_tokens: 500000,
      cost_usd: 14,
      usage_source: 'estimated',
    });
    expect(await tokensOf(state)).toBe('2500000');
  });

  test('context columns are stored only when the usage object has them', () => {
    const present = stored(
      { usage: { inputTokens: 8, outputTokens: 1, context_used: 100, context_window: 200 }, costUsd: 0.5 },
      ['cost'],
    );
    expect(usageRow(present)).toEqual({
      ...EMPTY,
      input_tokens: 8,
      output_tokens: 1,
      context_used: 100,
      context_window: 200,
      cost_usd: 0.5,
      usage_source: 'reported',
    });

    const zeroContext = stored(
      { usage: { inputTokens: 1, context_used: 0, context_window: 0 }, costUsd: 0 },
      ['cost'],
    );
    expect(usageRow(zeroContext)).toEqual({
      ...EMPTY,
      input_tokens: 1,
      context_used: 0,
      context_window: 0,
      cost_usd: 0,
      usage_source: 'reported',
    });

    const absent = stored({ usage: { inputTokens: 8, outputTokens: 1 }, costUsd: 0.5 }, ['cost']);
    expect(usageRow(absent).context_used).toBeNull();
    expect(usageRow(absent).context_window).toBeNull();

    const invalid = stored(
      { usage: { inputTokens: 8, outputTokens: 1, context_used: -1, context_window: 1.5 }, costUsd: 0.5 },
      ['cost'],
    );
    expect(usageRow(invalid)).toEqual({
      ...EMPTY,
      input_tokens: 8,
      output_tokens: 1,
      cost_usd: 0.5,
      usage_source: 'reported',
    });
  });

  test('a step with no dollar figure still writes no usage event', async () => {
    const missing = cappedBuilding('usage-missing', { capUsd: 5, cost: costOptions({ expectedUsage: ['tokens'] }) });
    const missingOutcome = await runSteps(missing.options([stepSpec('implement')]));
    expect(missingOutcome.status).toBe('cost_missing');
    expect(Number(missing.state.rows("SELECT COUNT(*) AS n FROM events WHERE run_id = 'run-1' AND type = 'usage'")[0]?.n)).toBe(0);

    const unpriced = cappedBuilding('usage-full', {
      capUsd: 5,
      cost: costOptions({ rateTable: {}, expectedUsage: ['tokens'] }),
    });
    const unpricedOutcome = await runSteps(unpriced.options([stepSpec('implement')]));
    expect(unpricedOutcome.status).toBe('cost_missing');
    expect(Number(unpriced.state.rows("SELECT COUNT(*) AS n FROM events WHERE run_id = 'run-1' AND type = 'usage'")[0]?.n)).toBe(0);

    const state = runStateFixture();
    const wrote = recordUsage(
      state.context,
      costOptions({ expectedUsage: [] }),
      { runId: 'run-1', stepId: 'implement', attempt: 1, role: 'implementer', model: 'example-model' },
      { exitReason: 'ok' },
    );
    expect(wrote).toBe(false);
    expect(Number(state.rows("SELECT COUNT(*) AS n FROM events WHERE run_id = 'run-1' AND type = 'usage'")[0]?.n)).toBe(0);
  });
});
