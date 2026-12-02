import { describe, expect, test } from 'vitest';

import { judgeGate } from '../../src/gates/gate.js';

describe('judging a gate', () => {
  test('a gate command that produces no rows is inspected_nothing and fails', () => {
    expect(judgeGate([])).toEqual({ status: 'inspected_nothing', ok: false });
    expect(judgeGate([{ item: 'gates.test', ok: true }])).toEqual({ status: 'pass', ok: true });
    expect(judgeGate([{ item: 'gates.test', ok: false, note: 'exit 1' }])).toEqual({ status: 'fail', ok: false });
  });
});
