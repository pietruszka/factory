import { expect, test } from 'vitest';

import { junitRows, readJunitReport } from '../../src/gates/junit.js';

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
