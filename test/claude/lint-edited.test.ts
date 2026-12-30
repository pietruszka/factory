import { spawnSync } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { cleanupTempHomes, makeTempHome } from '../support/temp-home.js';
import { REPO_ROOT } from '../support/todo-sandbox.js';

afterEach(cleanupTempHomes);

/** A temp project with this repo's lint setup and one file, so nothing is written into the repo. */
function editFile(path: string, content: string) {
  const root = makeTempHome();
  for (const name of ['node_modules', 'oxlint.config.ts', 'tools', 'tsconfig.json']) {
    symlinkSync(join(REPO_ROOT, name), join(root, name));
  }
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, path), content);
  return spawnSync(process.execPath, [join(REPO_ROOT, '.claude', 'hooks', 'lint-edited.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    input: JSON.stringify({ tool_input: { file_path: join(root, path) } }),
  });
}

describe('the hook that lints an edited file', () => {
  test('a lint error is reported to Claude', () => {
    const result = editFile('src/a.ts', 'export const now = () => Date.now();\n');

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('use Deps');
  });

  test('a clean file gives no output', () => {
    const result = editFile('src/a.ts', 'export const one = 1;\n');

    expect([result.status, result.stdout, result.stderr]).toEqual([0, '', '']);
  });

  test('a file outside the linted folders gives no output', () => {
    const result = editFile('a.ts', 'export var one = 1;\n');

    expect([result.status, result.stdout, result.stderr]).toEqual([0, '', '']);
  });
});
