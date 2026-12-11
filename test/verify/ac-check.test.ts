import { afterEach, describe, expect, test } from 'vitest';

import { acCheck, latestGatesTestOk } from '../../src/verify/verifier.js';
import { cleanupRunStateTest, runStateFixture } from '../support/run-state.js';

afterEach(async () => {
  await cleanupRunStateTest();
});

const GATE_PAYLOAD = { command: 'npm test', exit_code: 0, timed_out: false, log_path: 'evidence/gates/test-1.log' };
const TEST_CHECK = { ac: 1, test: 'test/a.test.ts::first criterion' };

describe('ac check', () => {
  test('a criterion whose latest gates.test row failed is named', () => {
    const state = runStateFixture();
    const first = state.fx.log.appendEvent({ run_id: 'run-1', type: 'gate', status: 'ok', payload: GATE_PAYLOAD });
    state.fx.log.appendCheckRows(first.id, [{ gate: 'test', item: 'gates.test', ok: true, note: 'exit 0' }]);
    expect(latestGatesTestOk(state.fx.reader, 'run-1')).toBe(true);
    const second = state.fx.log.appendEvent({ run_id: 'run-1', type: 'gate', status: 'failed', payload: GATE_PAYLOAD });
    state.fx.log.appendCheckRows(second.id, [{ gate: 'test', item: 'gates.test', ok: false, note: 'exit 1' }]);

    const gatesTestPassed = latestGatesTestOk(state.fx.reader, 'run-1');

    expect(gatesTestPassed).toBe(false);
    const file = { path: 'test/a.test.ts', sha256: 'abc' };
    expect(acCheck({ checks: [TEST_CHECK], frozenFiles: [file], presentFiles: [file], gatesTestPassed })).toEqual([
      { item: 'ac-1', ok: false, note: 'gates.test did not pass' },
    ]);
  });

  test('an ac check names the first failing reason', () => {
    const check = { ac: 1, test: 'test/a.test.ts::adds one' };
    const frozen = { path: 'test/a.test.ts', sha256: 'abc' };
    const changed = { path: 'test/a.test.ts', sha256: 'def' };

    expect(acCheck({ checks: [TEST_CHECK], frozenFiles: [], presentFiles: [], gatesTestPassed: false })).toEqual([
      { item: 'ac-1', ok: false, note: 'test/a.test.ts is missing' },
    ]);
    expect(acCheck({ checks: [check], frozenFiles: [], presentFiles: [frozen], gatesTestPassed: false })).toEqual([
      { item: 'ac-1', ok: false, note: 'test/a.test.ts was not frozen' },
    ]);
    expect(acCheck({ checks: [check], frozenFiles: [frozen], presentFiles: [changed], gatesTestPassed: false })).toEqual([
      { item: 'ac-1', ok: false, note: 'test/a.test.ts changed since it was frozen' },
    ]);
    expect(
      acCheck({ checks: [{ ac: 1, manual: 'checked by hand' }], frozenFiles: [], presentFiles: [], gatesTestPassed: false }),
    ).toEqual([{ item: 'ac-1', ok: true, note: 'manual check' }]);
  });
});
