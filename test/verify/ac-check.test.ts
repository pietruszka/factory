import { expect, test } from 'vitest';

import { acCheck, type StoredTest } from '../../src/verify/verifier.js';

const FILE = { path: 'test/a.test.ts', sha256: 'abc' };
const CHANGED = { path: 'test/a.test.ts', sha256: 'def' };
const REF = 'test/a.test.ts::first criterion';
const CHECK = { ac: 1, test: REF };
const REPORT: StoredTest = { item: 'gates.test_report', ok: true, note: 'parsed' };

function named(note: string, item = REF, ok = note === 'passed'): StoredTest {
  return { item, ok, note };
}

test('a criterion whose latest gates.test row failed is named', () => {
  expect(acCheck({
    checks: [CHECK],
    frozenFiles: [FILE],
    presentFiles: [FILE],
    testRows: [{ item: 'gates.test', ok: false, note: 'exit 1' }],
  })).toEqual([{ item: 'ac-1', ok: false, note: 'not verified per test: no test report' }]);
});

test('an ac check names the first failing reason', () => {
  const check = { ac: 1, test: 'test/a.test.ts::adds one' };

  expect(acCheck({ checks: [CHECK], frozenFiles: [], presentFiles: [], testRows: undefined })).toEqual([
    { item: 'ac-1', ok: false, note: 'test/a.test.ts is missing' },
  ]);
  expect(acCheck({ checks: [check], frozenFiles: [], presentFiles: [FILE], testRows: undefined })).toEqual([
    { item: 'ac-1', ok: false, note: 'test/a.test.ts was not frozen' },
  ]);
  expect(acCheck({ checks: [check], frozenFiles: [FILE], presentFiles: [CHANGED], testRows: undefined })).toEqual([
    { item: 'ac-1', ok: false, note: 'test/a.test.ts changed since it was frozen' },
  ]);
  expect(acCheck({
    checks: [{ ac: 1, manual: 'checked by hand' }],
    frozenFiles: [],
    presentFiles: [],
    testRows: undefined,
  })).toEqual([{ item: 'ac-1', ok: true, note: 'manual check' }]);
});

test('a named test that is not in the report is not ok', () => {
  expect(acCheck({
    checks: [CHECK],
    frozenFiles: [FILE],
    presentFiles: [FILE],
    testRows: [REPORT, named('passed', 'test/a.test.ts::other')],
  })).toEqual([{ item: 'ac-1', ok: false, note: `${REF} is not in the test report` }]);
});

test('a skipped named test is not ok', () => {
  expect(acCheck({
    checks: [CHECK],
    frozenFiles: [FILE],
    presentFiles: [FILE],
    testRows: [REPORT, named('skipped')],
  })).toEqual([{ item: 'ac-1', ok: false, note: `${REF} was skipped` }]);
});

test('an errored named test is not ok', () => {
  expect(acCheck({
    checks: [CHECK],
    frozenFiles: [FILE],
    presentFiles: [FILE],
    testRows: [REPORT, named('error')],
  })).toEqual([{ item: 'ac-1', ok: false, note: `${REF} errored` }]);
});

test('a named test that passed is ok when another stored test failed', () => {
  expect(acCheck({
    checks: [CHECK],
    frozenFiles: [FILE],
    presentFiles: [FILE],
    testRows: [
      { item: 'gates.test', ok: false, note: 'exit 1' },
      REPORT,
      named('passed'),
      named('failed', 'test/other.test.ts::unrelated', false),
    ],
  })).toEqual([{ item: 'ac-1', ok: true }]);
});

test('a named test that passed is ok', () => {
  expect(acCheck({
    checks: [CHECK],
    frozenFiles: [FILE],
    presentFiles: [FILE],
    testRows: [REPORT, named('passed')],
  })).toEqual([{ item: 'ac-1', ok: true }]);
});

test('a test ac with no stored report is not verified per test', () => {
  expect(acCheck({
    checks: [CHECK],
    frozenFiles: [FILE],
    presentFiles: [FILE],
    testRows: undefined,
  })).toEqual([{ item: 'ac-1', ok: false, note: 'not verified per test: no test report' }]);
});

test('flow H passes no frozen files: the file and its named test still decide (FAC-243)', () => {
  const chore = { checks: [CHECK], frozenFiles: undefined, presentFiles: [FILE], testRows: [REPORT, named('passed')] };

  expect(acCheck(chore)).toEqual([{ item: 'ac-1', ok: true }]);
  expect(acCheck({ ...chore, presentFiles: [] })).toEqual([{ item: 'ac-1', ok: false, note: 'test/a.test.ts is missing' }]);
  expect(acCheck({ ...chore, testRows: [REPORT, named('failed')] })).toEqual([{ item: 'ac-1', ok: false, note: `${REF} failed` }]);
});
