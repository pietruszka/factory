import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

import { REPO_ROOT } from '../support/todo-sandbox.js';

const CORE_DIRS = ['src/cli', 'src/run', 'src/run-state', 'src/plan', 'src/router'];
const CLIENT_BRANCH =
  /\bclient\w*\s*[!=]==?\s*['"`]|['"`]\w+['"`]\s*[!=]==?\s*\w*client|\bcase\s+['"`](?:opencode|cursor)['"`]/i;

describe('the core has no client-specific branch', () => {
  test('the core has no client-specific branch', () => {
    const hits = CORE_DIRS.flatMap((dir) =>
      readdirSync(join(REPO_ROOT, dir), { recursive: true })
        .map(String)
        .filter((file) => file.endsWith('.ts'))
        .map((file) => join(dir, file))
        .filter((file) => readFileSync(join(REPO_ROOT, file), 'utf8').split('\n').some((line) => CLIENT_BRANCH.test(line))),
    );

    expect(hits).toEqual([]);
  });

  test('the scan catches a client branch', () => {
    expect(CLIENT_BRANCH.test("if (client === 'opencode') {")).toBe(true);
    expect(CLIENT_BRANCH.test("switch (name) { case 'opencode':")).toBe(true);
    expect(CLIENT_BRANCH.test("const client = 'cli';")).toBe(false);
  });
});
