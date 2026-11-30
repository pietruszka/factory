import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SLOW = 20_000;

// Needles are built at runtime so this file holds no literal user-home path.
const USERS_DIR = ['', 'Users', ''].join('/');
const HOME_DIR = ['', 'home', ''].join('/');

type Diagnostic = { code: string; message: string; filename: string };
type LintRun = { status: number | null; diagnostics: Diagnostic[] };

// Writes `files` into a temp copy of the lint setup and runs the real oxlint binary over it.
function lint(files: Record<string, string>): LintRun {
  const dir = mkdtempSync(join(tmpdir(), 'fac-83-'));
  try {
    for (const name of ['oxlint.config.ts', 'package.json', 'tsconfig.json']) {
      copyFileSync(join(repoRoot, name), join(dir, name));
    }
    for (const name of ['node_modules', 'tools']) {
      symlinkSync(join(repoRoot, name), join(dir, name), 'dir');
    }
    for (const [path, source] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), source);
    }
    const roots = new Set(Object.keys(files).map((path) => path.split('/')[0] ?? ''));
    const result = spawnSync(
      join(repoRoot, 'node_modules/.bin/oxlint'),
      ['-c', 'oxlint.config.ts', '--format=json', ...roots],
      { cwd: dir, encoding: 'utf8' },
    );
    const fail = (why: string): Error => new Error(`${why}: status ${result.status}, stderr ${result.stderr}`);
    if (result.error) {
      throw fail(String(result.error));
    }
    let diagnostics: Diagnostic[];
    try {
      diagnostics = (JSON.parse(result.stdout) as { diagnostics: Diagnostic[] }).diagnostics;
    } catch {
      throw fail('oxlint stdout is not JSON');
    }
    if (!Array.isArray(diagnostics)) {
      throw fail('oxlint JSON has no diagnostics');
    }
    return { status: result.status, diagnostics };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function at(run: LintRun, path: string, code: string): Diagnostic[] {
  return run.diagnostics.filter((d) => d.filename === path && d.code === code);
}

function expectHit(run: LintRun, path: string, code: string): void {
  expect(run.status).not.toBe(0);
  expect(at(run, path, code).length).toBeGreaterThan(0);
}

const USE_DEPS = 'local(use-deps)';
const NO_HOME = 'local(no-home-paths)';

const CLOCK_SNIPPETS: Array<[string, string]> = [
  ['Date.now()', 'export const t = Date.now();'],
  ['new Date()', 'export const t = new Date();'],
  ['new Date(0)', 'export const t = new Date(0);'],
  ['setTimeout(fn, 1)', 'export const t = setTimeout(() => {}, 1);'],
  ['setInterval(fn, 1)', 'export const t = setInterval(() => {}, 1);'],
  ['Math.random()', 'export const t = Math.random();'],
  ['crypto.randomUUID()', 'export const t = crypto.randomUUID();'],
];

describe('clock and randomness lint rule', () => {
  test.each(CLOCK_SNIPPETS)(
    'flags clock calls outside deps.ts: %s',
    (_label, code) => {
      const run = lint({ 'src/core/x.ts': code });

      expectHit(run, 'src/core/x.ts', USE_DEPS);
      const hits = at(run, 'src/core/x.ts', USE_DEPS);
      expect(hits).toHaveLength(1);
      expect(hits[0]?.message).toBe('use Deps (P-14)');
    },
    SLOW,
  );

  test.each(CLOCK_SNIPPETS)(
    'allows clock calls in deps.ts: %s',
    (_label, code) => {
      const run = lint({ 'src/platform/deps.ts': code, 'src/core/x.ts': code });

      expectHit(run, 'src/core/x.ts', USE_DEPS);
      expect(at(run, 'src/platform/deps.ts', USE_DEPS)).toEqual([]);
    },
    SLOW,
  );

  test(
    'flags Date.now in paths.ts',
    () => {
      expectHit(lint({ 'src/platform/paths.ts': 'export const t = Date.now();' }), 'src/platform/paths.ts', USE_DEPS);
    },
    SLOW,
  );

  test.each(CLOCK_SNIPPETS)(
    'flags clock calls in src/platform/errors.ts: %s',
    (_label, code) => {
      expectHit(lint({ 'src/platform/errors.ts': code }), 'src/platform/errors.ts', USE_DEPS);
    },
    SLOW,
  );

  test(
    'allows clock calls under test and scripts',
    () => {
      const code = 'export const t = Date.now();';
      const run = lint({ 'test/x.test.ts': code, 'scripts/x.ts': code, 'src/core/x.ts': code });

      expectHit(run, 'src/core/x.ts', USE_DEPS);
      expect(at(run, 'test/x.test.ts', USE_DEPS)).toEqual([]);
      expect(at(run, 'scripts/x.ts', USE_DEPS)).toEqual([]);
    },
    SLOW,
  );

  test(
    'an unused variable under test/ is reported',
    () => {
      expectHit(lint({ 'test/x.test.ts': 'const unused = 1;\nexport const x = 1;\n' }), 'test/x.test.ts', 'eslint(no-unused-vars)');
    },
    SLOW,
  );

  test(
    'flags a floating promise in src',
    () => {
      const code = 'export async function f(): Promise<void> { Promise.resolve(1); }\n';

      expectHit(lint({ 'src/core/float.ts': code }), 'src/core/float.ts', 'typescript(no-floating-promises)');
    },
    SLOW,
  );
});

describe('hard-coded home path lint rule', () => {
  const PATH_SNIPPETS: Array<[string, string]> = [
    ['a user-home literal', `export const p = '${USERS_DIR}someone/work';`],
    ['a linux home literal', `export const p = '${HOME_DIR}someone/work';`],
    ['a literal ~/.factory', "export const p = '~/.factory/config';"],
  ];

  test.each(PATH_SNIPPETS)(
    'flags home-path literals in src/core: %s',
    (_label, code) => {
      expectHit(lint({ 'src/core/x.ts': code }), 'src/core/x.ts', NO_HOME);
    },
    SLOW,
  );

  test(
    'allows the factory-home literal in paths.ts',
    () => {
      const code = "export const p = '~/.factory/config';";
      const run = lint({ 'src/core/x.ts': code, 'src/platform/paths.ts': code });

      expectHit(run, 'src/core/x.ts', NO_HOME);
      expect(at(run, 'src/platform/paths.ts', NO_HOME)).toEqual([]);
    },
    SLOW,
  );

  test(
    'allows an ordinary users/home string',
    () => {
      const run = lint({ 'src/core/x.ts': "export const p = 'users/home';" });

      expect(run.diagnostics.map((d) => d.code)).not.toContain(NO_HOME);
    },
    SLOW,
  );
});

describe('repo-wide oxlint', () => {
  test(
    'oxlint passes on the repo',
    () => {
      const result = spawnSync(
        join(repoRoot, 'node_modules/.bin/oxlint'),
        ['-c', 'oxlint.config.ts', 'src', 'test', 'scripts'],
        { cwd: repoRoot, encoding: 'utf8' },
      );

      expect(result.status, `${result.error ?? ''}${result.stdout}${result.stderr}`).toBe(0);
    },
    30_000,
  );
});

describe('repo scan for hard-coded user paths', () => {
  function listFiles(dir: string, skip: (path: string) => boolean): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = join(dir, entry.name);
      if (skip(full)) {
        return [];
      }
      return entry.isDirectory() ? listFiles(full, skip) : [full];
    });
  }

  test('no user-home path substring in src, test, or docs', () => {
    const skip = (path: string): boolean =>
      path.includes('node_modules') ||
      path.includes(join('docs', '.vitepress', 'dist')) ||
      path.includes(join('docs', '.vitepress', 'cache'));
    const files = ['src', 'test', 'docs'].flatMap((dir) => listFiles(join(repoRoot, dir), skip));

    const hits: string[] = [];
    for (const file of files) {
      if (readFileSync(file, 'utf8').includes(USERS_DIR)) {
        hits.push(relative(repoRoot, file));
      }
    }

    expect(files.length).toBeGreaterThan(0);
    expect(hits).toEqual([]);
  });
});
