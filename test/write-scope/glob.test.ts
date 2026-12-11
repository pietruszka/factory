import { describe, expect, test } from 'vitest';

import { globProblem } from '../../src/write-scope/glob.js';

const RELATIVE = 'write it relative to the worktree';

describe('globProblem', () => {
  test.each([
    ['./.github/**', `"./.github/**" has a "." segment; ${RELATIVE}`],
    ['/src/**', `"/src/**" starts with "/"; ${RELATIVE}`],
    ['src/../docs/**', `"src/../docs/**" has a ".." segment; ${RELATIVE}`],
    ['src//a.ts', `"src//a.ts" has an empty segment; ${RELATIVE}`],
    ['src/./a.ts', `"src/./a.ts" has a "." segment; ${RELATIVE}`],
    ['src\\a.ts', '"src\\a.ts" contains a backslash; write it with "/" separators'],
    ['.github/**', undefined],
    ['src/**', undefined],
    ['**/*.md', undefined],
    ['docs/', undefined],
    ['src/pages/[id].tsx', undefined],
    ['src/{a,b}.ts', undefined],
  ])('%j', (glob, expected) => {
    expect(globProblem(glob)).toBe(expected);
  });
});
