import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';

import { appRunCommand, byteSize, variant } from '../../ui/format';
import { matchesStatus } from '../../ui/views/run-list/display';
import { cleanupTempHomes, makeTempHome } from '../support/temp-home';

const MB = 1024 * 1024;

test.each([
  [0, '0 B'],
  [1023, '1023 B'],
  [1024, '1.0 KB'],
  [10 * 1024, '10 KB'],
  [MB - 1024, '1023 KB'],
  [MB, '1.0 MB'],
  [10 * MB, '10 MB'],
])('%d bytes reads %s', (bytes, label) => {
  expect(byteSize(bytes)).toBe(label);
});

afterEach(cleanupTempHomes);

test('a changes_requested run is live work with an amber badge', () => {
  expect(variant('changes_requested')).toBe('amber');
  expect(matchesStatus('changes_requested', 'active')).toBe(true);
});

test('the run command works in a shell with no PORT, from a path with a space, and leaves that shell where it was', () => {
  const worktree = join(makeTempHome('factory run app-'), 'work tree');
  mkdirSync(join(worktree, 'apps/web'), { recursive: true });
  const app = { command: 'echo "$PORT $PWD"', port: 5199, cwd: 'apps/web' };
  const env = { PATH: process.env.PATH };
  const run = (script: string): string => execFileSync('sh', ['-c', script], { cwd: '/', env, encoding: 'utf8' });

  expect(run(`${appRunCommand(worktree, app)}; echo "[$PORT] $PWD"`)).toBe(`5199 ${worktree}/apps/web\n[] /\n`);
  expect(run(appRunCommand(worktree, { ...app, port: null, cwd: null }))).toBe(` ${worktree}\n`);
});
