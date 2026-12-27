import { readFileSync } from 'node:fs';

import { expect, test } from 'vitest';

import { junitRows, readJunitReport } from '../../src/gates/junit.js';
import { acCheck, matchNamedTest, type StoredTest } from '../../src/verify/verifier.js';

test('a passed testcase is passed', () => {
  const report = readJunitReport(
    '<?xml version="1.0"?><testsuite name="cart"><testcase classname="cart" name="adds an item" file="test/cart.test.ts"/></testsuite>',
  );

  expect(report).toEqual({
    parsed: true,
    cases: [{
      file: 'test/cart.test.ts',
      classname: 'cart',
      name: 'adds an item',
      suites: ['cart'],
      status: 'passed',
    }],
  });
  if (!report.parsed) return;
  expect(junitRows(report.cases)).toEqual([
    { item: 'test/cart.test.ts::adds an item', ok: true, note: 'passed' },
    { item: 'test/cart.test.ts::cart > adds an item', ok: true, note: 'passed' },
  ]);
});

test('a failure child, an error child and a skipped child set the status', () => {
  const report = readJunitReport([
    '<testsuites>',
    '<testcase name="a"><failure message="no">boom</failure></testcase>',
    '<testcase name="b"><error message="boom"/></testcase>',
    '<testcase name="c"><skipped/></testcase>',
    '<testcase name="d"><failure/><error/></testcase>',
    '</testsuites>',
  ].join(''));

  expect(report).toEqual({
    parsed: true,
    cases: [
      { file: null, classname: null, name: 'a', suites: [], status: 'failed' },
      { file: null, classname: null, name: 'b', suites: [], status: 'error' },
      { file: null, classname: null, name: 'c', suites: [], status: 'skipped' },
      { file: null, classname: null, name: 'd', suites: [], status: 'error' },
    ],
  });
});

test('classname is the file only when no file attribute is set', () => {
  const fromClass = readJunitReport('<testcase classname="test/cart.test.ts" name="adds an item"/>');
  const fromFile = readJunitReport('<testcase classname="Cart" name="adds an item" file="test/cart.test.ts"/>');
  const fromSuite = readJunitReport('<testsuite file="test/cart.test.ts"><testcase classname="Cart" name="adds an item"/></testsuite>');

  if (!fromClass.parsed || !fromFile.parsed || !fromSuite.parsed) throw new Error('parsed');
  expect(junitRows(fromClass.cases).map((row) => row.item)).toEqual(['test/cart.test.ts::adds an item']);
  expect(junitRows(fromFile.cases).map((row) => row.item)).toEqual(['test/cart.test.ts::adds an item']);
  expect(fromFile.cases[0]?.classname).toBe('Cart');
  expect(junitRows(fromSuite.cases).map((row) => row.item)).toEqual(['test/cart.test.ts::adds an item']);
});

test('text that is not junit xml does not parse', () => {
  expect(readJunitReport('<testcase name="a"')).toEqual({ parsed: false });
  expect(readJunitReport('<testsuites></testcase>')).toEqual({ parsed: false });
});

test('an empty testsuites document parses as no cases', () => {
  expect(readJunitReport('<testsuites></testsuites>')).toEqual({ parsed: true, cases: [] });
  expect(readJunitReport('<testsuites/>')).toEqual({ parsed: true, cases: [] });
});

function stored(report: ReturnType<typeof readJunitReport>): StoredTest[] {
  if (!report.parsed) throw new Error('parsed');
  return junitRows(report.cases).map((row) => ({ item: row.item, ok: row.ok, note: row.note }));
}

test('a bare name and a suite title both match', () => {
  const rows = stored(readJunitReport('<testsuite name="cart"><testcase name="adds an item" file="test/cart.test.ts"/></testsuite>'));

  expect(matchNamedTest('test/cart.test.ts::adds an item', rows)).toEqual({ kind: 'passed' });
  expect(matchNamedTest('test/cart.test.ts::cart > adds an item', rows)).toEqual({ kind: 'passed' });
});

test('two report tests that match one name are ambiguous', () => {
  const rows: StoredTest[] = [
    { item: 'test/cart.test.ts::adds an item', ok: true, note: 'passed' },
    { item: 'test/cart.test.ts::adds an item', ok: false, note: 'failed' },
  ];

  expect(matchNamedTest('test/cart.test.ts::adds an item', rows)).toEqual({ kind: 'ambiguous' });
  const file = { path: 'test/cart.test.ts', sha256: 'abc' };
  expect(acCheck({
    checks: [{ ac: 1, test: 'test/cart.test.ts::adds an item' }],
    frozenFiles: [file],
    presentFiles: [file],
    testRows: [{ item: 'gates.test_report', ok: true, note: 'parsed' }, ...rows],
  })).toEqual([{ item: 'ac-1', ok: false, note: 'test/cart.test.ts::adds an item is ambiguous' }]);
});

test('the file matches on equality or a slash boundary', () => {
  const rows: StoredTest[] = [
    { item: 'src/test/cart.test.ts::adds an item', ok: true, note: 'passed' },
    { item: 'not-test/cart.test.ts::adds an item', ok: false, note: 'failed' },
  ];

  expect(matchNamedTest('test/cart.test.ts::adds an item', rows)).toEqual({ kind: 'passed' });
  expect(matchNamedTest('test/cart.test.ts::adds an item', [
    { item: 'test/cart.test.ts::adds an item', ok: true, note: 'passed' },
  ])).toEqual({ kind: 'passed' });
  expect(matchNamedTest('not-test/cart.test.ts::adds an item', rows)).toEqual({ kind: 'failed' });
  expect(matchNamedTest('cart.test.ts::missing', rows)).toEqual({ kind: 'missing' });
});

test('a vitest junit report uses the classname when file is absent', () => {
  const xml = readFileSync(new URL('./fixtures/vitest-junit.xml', import.meta.url), 'utf8');
  const report = readJunitReport(xml);

  expect(report).toEqual({
    parsed: true,
    cases: [{
      file: null,
      classname: 'test/cart.test.ts',
      name: 'adds an item & checks out',
      suites: ['test/cart.test.ts'],
      status: 'passed',
    }],
  });
  if (!report.parsed) return;
  expect(junitRows(report.cases)).toEqual([
    { item: 'test/cart.test.ts::adds an item & checks out', ok: true, note: 'passed' },
    { item: 'test/cart.test.ts::test/cart.test.ts > adds an item & checks out', ok: true, note: 'passed' },
  ]);
});

test('a test inside describe in a vitest report matches with and without the describe title', () => {
  const suite = (cases: string) => stored(readJunitReport(`<testsuite name="src/todos.test.ts">${cases}</testsuite>`));
  const nested = '<testcase classname="src/todos.test.ts" name="todos &gt; ticks one"/>';

  expect(matchNamedTest('src/todos.test.ts::ticks one', suite(nested))).toEqual({ kind: 'passed' });
  expect(matchNamedTest('src/todos.test.ts::todos > ticks one', suite(nested))).toEqual({ kind: 'passed' });
  expect(matchNamedTest('src/todos.test.ts::one', suite(nested))).toEqual({ kind: 'missing' });

  const other = '<testcase classname="src/todos.test.ts" name="list &gt; ticks one"><failure/></testcase>';
  expect(matchNamedTest('src/todos.test.ts::ticks one', suite(nested + other))).toEqual({ kind: 'ambiguous' });
  expect(matchNamedTest('src/todos.test.ts::list > ticks one', suite(nested + other))).toEqual({ kind: 'failed' });
});
