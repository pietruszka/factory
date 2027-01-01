import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { runGit, textAtCommit } from '../../src/worktree/git.js';
import { cleanupTempHomes, makeTempHome } from '../support/temp-home.js';
import { makeWorkRepo } from '../support/work-repo.js';

afterEach(cleanupTempHomes);

const USER_NAME = 'factory-git-profile-user';

function writeGlobalConfig(home: string, body: string): void {
  writeFileSync(join(home, '.gitconfig'), body, 'utf8');
}

function initRepo(home: string): string {
  const repo = join(home, 'repo');
  mkdirSync(repo);
  execFileSync('git', ['init', '-q'], {
    cwd: repo,
    env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: '1' },
  });
  return repo;
}

describe('runGit profiles', () => {
  test.each(['user', 'isolated'] as const)('%s runs git with a fixed locale', (profile) => {
    const home = makeTempHome();
    const repo = initRepo(home);

    expect(runGit({ PATH: process.env.PATH, HOME: home }, repo, ['-c', 'alias.locale=!echo $LC_ALL', 'locale'], { profile }).stdout).toBe('C');
  });

  test('user reads user.name from the global git config; isolated does not', () => {
    const home = makeTempHome();
    writeGlobalConfig(home, `[user]\n\tname = ${USER_NAME}\n`);
    const repo = initRepo(home);
    const env = { PATH: process.env.PATH, HOME: home };

    expect(runGit(env, repo, ['config', '--get', 'user.name'], { profile: 'user' })).toEqual({
      ok: true,
      stdout: USER_NAME,
      stderr: '',
    });
    expect(runGit(env, repo, ['config', '--get', 'user.name'], { profile: 'isolated' }).ok).toBe(false);
  });

  test('isolated extraEnv GIT_CONFIG_GLOBAL overrides /dev/null', () => {
    const home = makeTempHome();
    writeGlobalConfig(home, `[user]\n\tname = ${USER_NAME}\n`);
    const repo = initRepo(home);
    const env = { PATH: process.env.PATH, HOME: home };

    expect(
      runGit(env, repo, ['config', '--get', 'user.name'], {
        profile: 'isolated',
        extraEnv: { GIT_CONFIG_GLOBAL: join(home, '.gitconfig') },
      }),
    ).toEqual({ ok: true, stdout: USER_NAME, stderr: '' });
  });

  test('isolated does not run a post-checkout hook from the global hooks path', () => {
    const home = makeTempHome();
    const hooks = join(home, 'hooks');
    const marker = join(home, 'hook-ran');
    mkdirSync(hooks);
    writeFileSync(join(hooks, 'post-checkout'), `#!/bin/sh\necho ran > "${marker}"\n`, 'utf8');
    chmodSync(join(hooks, 'post-checkout'), 0o755);
    writeGlobalConfig(home, `[core]\n\thooksPath = ${hooks}\n`);
    const repo = initRepo(home);
    const env = { PATH: process.env.PATH, HOME: home };
    writeFileSync(join(repo, 'file.txt'), 'x\n', 'utf8');
    execFileSync('git', ['-c', 'user.email=dev@example.test', '-c', 'user.name=dev', 'add', 'file.txt'], {
      cwd: repo,
      env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
    });
    execFileSync(
      'git',
      ['-c', 'user.email=dev@example.test', '-c', 'user.name=dev', 'commit', '-q', '-m', 'init'],
      {
        cwd: repo,
        env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
      },
    );

    const result = runGit(env, repo, ['checkout', '--quiet', 'HEAD'], { profile: 'isolated' });

    expect(result.ok).toBe(true);
    expect(existsSync(marker)).toBe(false);
  });

  test('maxBuffer is passed to git; without it the 1 MiB default holds a small blob', () => {
    const home = makeTempHome();
    const repo = initRepo(home);
    const env = { PATH: process.env.PATH, HOME: home };
    const body = 'x'.repeat(200);
    writeFileSync(join(repo, 'file.txt'), body, 'utf8');
    execFileSync('git', ['add', 'file.txt'], {
      cwd: repo,
      env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
    });
    const show = ['cat-file', '-p', ':file.txt'];

    expect(runGit(env, repo, show, { profile: 'isolated', maxBuffer: 32 }).ok).toBe(false);
    expect(runGit(env, repo, show, { profile: 'isolated', maxBuffer: 1024 })).toEqual({ ok: true, stdout: body, stderr: '' });
    expect(runGit(env, repo, show, { profile: 'isolated' })).toEqual({ ok: true, stdout: body, stderr: '' });
  });
});

describe('textAtCommit', () => {
  test('reads the committed text, and undefined only for a path the commit does not have', () => {
    const home = makeTempHome();
    const env = { PATH: process.env.PATH, HOME: home };
    const path = join(home, 'work');
    const { baseCommit } = makeWorkRepo(path);

    expect(textAtCommit(env, path, baseCommit, 'src/app.ts')).toBe('export const app = 1;');
    expect(textAtCommit(env, path, baseCommit, 'src/later.ts')).toBeUndefined();
    expect(() => textAtCommit(env, path, '0'.repeat(40), 'src/app.ts')).toThrow(
      expect.objectContaining({ code: 'base_unreadable', where: path }),
    );
  });
});
