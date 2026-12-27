import { expect, test } from 'vitest';

import { namesFailedTest, testOneCommand } from '../../src/run/reproducing.js';

test('testOneCommand quotes the file and escapes the name', () => {
  expect(testOneCommand('vitest run {file} -t {name}', 'src/a b.test.ts', "it's (one) {file} $& `id`")).toBe(
    "vitest run 'src/a b.test.ts' -t 'it'\\''s \\(one\\) \\{file\\} \\$& `id`'",
  );
});

test('a describe title in the name is matched with the space that test runners join it with', () => {
  const command = testOneCommand('vitest run {file} -t {name}', 'src/todos.test.ts', 'todos > ticks one');
  expect(command).toBe("vitest run 'src/todos.test.ts' -t 'todos (?:> )?ticks one'");
});

test.each([
  ['vitest', ' FAIL  src/a.test.ts > todos > ticks one\n'],
  ['vitest with colour', '\u001B[31m   \u001B[31m×\u001B[31m ticks one\u001B[39m\u001B[32m 5\u001B[2mms\u001B[22m\n'],
  ['jest', '  ● todos › ticks one\n'],
  ['jest summary', '    ✕ ticks one (5 ms)\n'],
  ['vitest with a retry', '   × ticks one 6ms (retry x2)\n'],
  ['vitest summary with retries', ' FAIL  src/a.test.ts > todos > ticks one (initial run, 1st retry, 2nd retry)\n'],
  ['mocha', '    1) ticks one\n'],
  ['tap', 'not ok 1 - ticks one\n'],
])('%s output names the failed test', (_, output) => {
  expect(namesFailedTest(output, 'todos > ticks one')).toBe(true);
});

test.each([
  ['a file that does not load', " FAIL  src/a.test.ts [ src/a.test.ts ]\nError: Cannot find module './nope'\n      2| test('ticks one', () => {});\n"],
  ['another failed test', ' FAIL  src/a.test.ts > ticks one twice\n'],
  ['a longer name that ends the same', ' FAIL  src/a.test.ts > never ticks one\n'],
  ['a longer name in brackets', ' FAIL  src/a.test.ts > ticks one (when empty)\n'],
  ['a passed test', ' ✓ src/a.test.ts > ticks one 5ms\n'],
])('%s is not the named test failing', (_, output) => {
  expect(namesFailedTest(output, 'ticks one')).toBe(false);
});
