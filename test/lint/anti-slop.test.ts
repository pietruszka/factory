import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SLOW = 20_000;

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

function codes(run: LintRun): string[] {
  return run.diagnostics.map((d) => d.code);
}

function expectHit(run: LintRun, path: string, code: string): void {
  expect(run.status).not.toBe(0);
  expect(run.diagnostics.filter((d) => d.filename === path && d.code === code).length).toBeGreaterThan(0);
}

const CHAINED = 'type User = { id: string };\ndeclare const input: object;\nconst user = input as object as User;\n';

const SAFETY_HEAD = 'type UserId = string;\ndeclare const value: string;\n';
const SAFETY_NOTE = '// SAFETY: parseUserId validated the identifier before branding it.\n';
const SAFETY_CAST = 'const userId = value as UserId;\n';

// [label, path, source, expects a missing-comment report]
const SAFETY_ROWS: Array<[string, string, string, boolean]> = [
  ['comment above the const', 'src/x.ts', SAFETY_HEAD + SAFETY_NOTE + SAFETY_CAST, false],
  ['no comment', 'src/x.ts', SAFETY_HEAD + SAFETY_CAST, true],
  ['comment above the type alias', 'src/x.ts', SAFETY_NOTE + SAFETY_HEAD + SAFETY_CAST, true],
  ['no comment under test', 'test/x.ts', SAFETY_HEAD + SAFETY_CAST, false],
  ['no comment under scripts', 'scripts/x.ts', SAFETY_HEAD + SAFETY_CAST, false],
  ['as const', 'src/x.ts', 'const user = { id: "u" } as const;\n', false],
];

const REFLECT = [
  'const fn = (): void => {};',
  'const target = { id: "u" };',
  'Reflect.apply(fn, target, []);',
  'const id = Reflect.get(target, "id");',
  '',
].join('\n');

const MAP_THEN_FILTER = [
  'type User = { id: string };',
  'const users: User[] = [];',
  'function lookup(user: User): string | undefined {',
  '  return user.id;',
  '}',
  'const emails = users.map(lookup).filter((value) => value !== undefined);',
  '',
].join('\n');

const SPREAD = [
  'declare const retries: number | undefined;',
  'const options = { ...(retries === undefined ? {} : { retries }) };',
  '',
].join('\n');

const NAMED_OPTIONS = [
  'declare const retries: number | undefined;',
  'type Options = { retries?: number };',
  'const options: Options = {};',
  'if (retries !== undefined) {',
  '  options.retries = retries;',
  '}',
  '',
].join('\n');

const ALIAS = 'type Payload = unknown;\n';

const UNKNOWN_RETURN = 'export function read(raw: string): unknown { return JSON.parse(raw); }\n';

const PARSED_RETURN = [
  'import { z } from "zod";',
  'const Payload = z.object({ ok: z.literal(true) });',
  'export function read(raw: string) {',
  '  return Payload.parse(JSON.parse(raw));',
  '}',
  '',
].join('\n');

const WIDENED = [
  'type Price = { usd: number };',
  'const price: Price = { usd: 1 };',
  'const table: Record<string, Price> = { a: price };',
  '',
].join('\n');

const SATISFIES = [
  'type Price = { usd: number };',
  'const price: Price = { usd: 1 };',
  'const table = { a: price } satisfies Record<string, Price>;',
  '',
].join('\n');

const OPEN_ROW = 'type Row = Record<string, unknown>;\n';

const SCHEMA_ROW = [
  'import { z } from "zod";',
  'const RowSchema = z.object({ id: z.string() });',
  'type Row = z.infer<typeof RowSchema>;',
  '',
].join('\n');

const TYPEOF_AND_UNKNOWN = 'export function read(input: unknown): string { return typeof input === "string" ? input : ""; }\n';
const CLEAN_READ = 'export function read(input: string): string { return input; }\n';
const TYPE_GUARD = 'export function isName(input: unknown): input is string { return typeof input === "string"; }\n';

// A typeof existence probe on a declared binding, a parameter named `cause`, and a type-predicate subject.
const EXEMPT = [
  'declare const maybe: string;',
  'export const absent = typeof maybe === "undefined";',
  'export function describe(cause: unknown): string { return String(cause); }',
  'export function isName(input: unknown): input is string { return input === "name"; }',
  '',
].join('\n');

const BAD_HOOKS = [
  "import { useEffect, useState } from 'react';",
  'export function useTitle(title: string, on: boolean): void {',
  '  if (on) useState(0);',
  '  useEffect(() => {',
  '    document.title = title;',
  '  }, []);',
  '}',
  '',
].join('\n');

const OFF_PATTERNS = [
  'function handle(value: string) {',
  '  return value;',
  '}',
  'const CONFIG_SHAPE = { id: "1" };',
  'const first = 1;',
  'const second = 2;',
  '',
].join('\n');

const CURATED = [
  'quality/no-chained-type-assertions',
  'quality/no-conditional-empty-object-spread',
  'quality/no-unknown-type-aliases',
  'quality/no-unknown-returns',
  'quality/no-unsafe-dictionary-type',
  'quality/no-known-value-widening',
  'quality/no-widen-then-assert',
  'quality/no-object-parameters',
  'quality/no-reflect-apply',
  'quality/no-reflect-get',
  'quality/no-array-filter-map',
  'quality/no-reduce-accumulator-copy',
  'oxc/no-accumulating-spread',
  'local/no-module-mocking',
  'local/use-deps',
  'local/no-home-paths',
  'local/require-safety-comment',
  'local/no-runtime-typeof',
  'local/no-unknown-parameters',
  'react/rules-of-hooks',
  'react/exhaustive-deps',
];

const OFF_RULES = [
  'no-shape-in-symbol-names',
  'require-readable-spacing',
  'no-manual-effect-error-tag',
  'no-manual-tag-comparison',
  'no-manual-tagged-construction',
  'no-service-constructor-imports',
  'prefer-effect-match',
];

describe('anti-slop lint rules', () => {
  test('pins oxlint, drops eslint, and lints with oxlint then knip', () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      devDependencies: Record<string, string>;
      engines: { node: string };
      scripts: Record<string, string>;
    };

    expect(pkg.devDependencies.oxlint).toBe('1.95.0');
    expect(pkg.devDependencies['oxlint-tsgolint']).toBe('7.0.2009');
    expect(pkg.devDependencies['@nkzw/oxlint-config']).toBe('4.1.0');
    for (const name of ['eslint', '@eslint/js', 'typescript-eslint', '@oxlint/plugins']) {
      expect(pkg.devDependencies, name).not.toHaveProperty(name);
    }
    expect(pkg.engines.node).toBe('>=22.18');
    expect(pkg.scripts.lint).toBe('oxlint -c oxlint.config.ts src test scripts ui && knip');
    expect(existsSync(join(repoRoot, 'eslint.config.js'))).toBe(false);
  });

  test(
    'flags a chained assertion in src and not under test',
    () => {
      expectHit(lint({ 'src/x.ts': CHAINED }), 'src/x.ts', 'quality(no-chained-type-assertions)');
      expect(codes(lint({ 'test/x.ts': CHAINED }))).not.toContain('quality(no-chained-type-assertions)');
    },
    SLOW,
  );

  test(
    'requires a SAFETY comment on a src assertion',
    () => {
      const code = 'local(require-safety-comment)';
      for (const [label, path, source, flagged] of SAFETY_ROWS) {
        const run = lint({ [path]: source });
        if (flagged) {
          expectHit(run, path, code);
        } else {
          expect(codes(run), label).not.toContain(code);
        }
      }
    },
    SLOW,
  );

  test(
    'flags a conditional hook and a missing effect dependency in ui only',
    () => {
      const run = lint({ 'ui/x.tsx': BAD_HOOKS, 'src/x.ts': BAD_HOOKS });

      expectHit(run, 'ui/x.tsx', 'react-hooks(rules-of-hooks)');
      expectHit(run, 'ui/x.tsx', 'react-hooks(exhaustive-deps)');
      expect(run.diagnostics.filter((d) => d.filename === 'src/x.ts' && d.code.startsWith('react-hooks'))).toEqual([]);
    },
    SLOW,
  );

  test(
    'flags vi.mock',
    () => {
      expectHit(lint({ 'src/x.ts': 'vi.mock("./user-store");\n' }), 'src/x.ts', 'local(no-module-mocking)');
    },
    SLOW,
  );

  test(
    'flags an object parameter',
    () => {
      expectHit(lint({ 'src/x.ts': 'function save(value: object) {}\n' }), 'src/x.ts', 'quality(no-object-parameters)');
    },
    SLOW,
  );

  test(
    'flags Reflect.apply and Reflect.get',
    () => {
      const run = lint({ 'src/x.ts': REFLECT });

      expectHit(run, 'src/x.ts', 'quality(no-reflect-apply)');
      expectHit(run, 'src/x.ts', 'quality(no-reflect-get)');
    },
    SLOW,
  );

  test(
    'flags map then filter',
    () => {
      expectHit(lint({ 'src/x.ts': MAP_THEN_FILTER }), 'src/x.ts', 'quality(no-array-filter-map)');
    },
    SLOW,
  );

  test(
    'names accumulating spread on a copying reducer',
    () => {
      const source = 'const copy = [1, 2].reduce((acc, item) => [...acc, item], []);\n';

      expectHit(lint({ 'src/x.ts': source }), 'src/x.ts', 'oxc(no-accumulating-spread)');
    },
    SLOW,
  );

  test(
    'flags a conditional empty-object spread',
    () => {
      expectHit(lint({ 'src/x.ts': SPREAD }), 'src/x.ts', 'quality(no-conditional-empty-object-spread)');
    },
    SLOW,
  );

  test(
    'accepts a named optional type filled by if',
    () => {
      const reported = codes(lint({ 'src/x.ts': NAMED_OPTIONS }));

      expect(reported).not.toContain('quality(no-conditional-empty-object-spread)');
      expect(reported).not.toContain('quality(no-known-value-widening)');
    },
    SLOW,
  );

  test(
    'flags an unknown type alias in src and not under test',
    () => {
      expectHit(lint({ 'src/x.ts': ALIAS }), 'src/x.ts', 'quality(no-unknown-type-aliases)');
      expect(codes(lint({ 'test/x.ts': ALIAS }))).not.toContain('quality(no-unknown-type-aliases)');
    },
    SLOW,
  );

  test(
    'flags an unknown return in src and accepts a named schema parse',
    () => {
      expectHit(lint({ 'src/x.ts': UNKNOWN_RETURN }), 'src/x.ts', 'quality(no-unknown-returns)');
      expect(codes(lint({ 'src/x.ts': PARSED_RETURN }))).not.toContain('quality(no-unknown-returns)');
    },
    SLOW,
  );

  test(
    'flags a widened record and accepts satisfies',
    () => {
      expectHit(lint({ 'src/x.ts': WIDENED }), 'src/x.ts', 'quality(no-known-value-widening)');
      expect(codes(lint({ 'src/x.ts': SATISFIES }))).not.toContain('quality(no-known-value-widening)');
    },
    SLOW,
  );

  test(
    'flags an open dictionary of unknown and accepts a schema type',
    () => {
      expectHit(lint({ 'src/x.ts': OPEN_ROW }), 'src/x.ts', 'quality(no-unsafe-dictionary-type)');
      expect(codes(lint({ 'src/x.ts': SCHEMA_ROW }))).not.toContain('quality(no-unsafe-dictionary-type)');
    },
    SLOW,
  );

  test(
    'does not report the four boundary rules under test or scripts',
    () => {
      const source = [ALIAS, UNKNOWN_RETURN, WIDENED, OPEN_ROW].join('');
      const FOUR = [
        'quality(no-unknown-type-aliases)',
        'quality(no-unknown-returns)',
        'quality(no-known-value-widening)',
        'quality(no-unsafe-dictionary-type)',
      ];

      for (const path of ['test/x.ts', 'scripts/x.ts']) {
        const reported = codes(lint({ [path]: source })).filter((code) => FOUR.includes(code));

        expect(reported, path).toEqual([]);
      }
    },
    SLOW,
  );

  test(
    'flags a typeof and an unknown parameter in src',
    () => {
      const run = lint({ 'src/x.ts': TYPEOF_AND_UNKNOWN });

      expectHit(run, 'src/x.ts', 'local(no-runtime-typeof)');
      expectHit(run, 'src/x.ts', 'local(no-unknown-parameters)');
    },
    SLOW,
  );

  test(
    'accepts a string parameter in src',
    () => {
      const reported = codes(lint({ 'src/x.ts': CLEAN_READ }));

      expect(reported).not.toContain('local(no-runtime-typeof)');
      expect(reported).not.toContain('local(no-unknown-parameters)');
    },
    SLOW,
  );

  test(
    'does not report typeof or unknown parameters under test or scripts',
    () => {
      for (const path of ['test/x.ts', 'scripts/x.ts']) {
        const reported = codes(lint({ [path]: TYPEOF_AND_UNKNOWN }));

        expect(reported, path).not.toContain('local(no-runtime-typeof)');
        expect(reported, path).not.toContain('local(no-unknown-parameters)');
      }
    },
    SLOW,
  );

  test(
    'flags a typeof inside a type guard in src',
    () => {
      const run = lint({ 'src/x.ts': TYPE_GUARD });

      expectHit(run, 'src/x.ts', 'local(no-runtime-typeof)');
      expect(codes(run)).not.toContain('local(no-unknown-parameters)');
    },
    SLOW,
  );

  test(
    'keeps the three exemptions',
    () => {
      const reported = codes(lint({ 'src/x.ts': EXEMPT }));

      expect(reported).not.toContain('local(no-runtime-typeof)');
      expect(reported).not.toContain('local(no-unknown-parameters)');
    },
    SLOW,
  );

  test(
    'does not report the rules that stay off',
    () => {
      const reported = codes(lint({ 'src/x.ts': OFF_PATTERNS })).filter((code) => OFF_RULES.some((rule) => code.includes(rule)));

      expect(reported).toEqual([]);
    },
    SLOW,
  );

  test('lint docs name the rules, the SAFETY policy and FAC-84', () => {
    const script = 'oxlint -c oxlint.config.ts src test scripts ui && knip';
    const usersDir = ['', 'Users', ''].join('/');
    const rules = [...CURATED, 'src/platform/deps.ts', 'src/platform/paths.ts'];
    // [file, must contain, must not match]
    const checks: Array<[string, string[], RegExp[]]> = [
      [
        'docs/reference/lint.md',
        [
          'oxlint -c oxlint.config.ts src test scripts',
          'knip',
          '>=22.18',
          '// SAFETY:',
          '## Rules left off',
          '13909c9e07590f5a85d93c62712259fe14a883f7',
          '@nkzw/oxlint-config',
          'does not ship',
          'There is no direct effect dependency and no effect import in src, test, or scripts.',
          'Revisit only if Effect is added as a direct dependency.',
          'no-manual-effect-error-tag',
          'no-manual-tag-comparison',
          'no-manual-tagged-construction',
          'no-service-constructor-imports',
          'prefer-effect-match',
          'options.typeAware: true',
          'oxlint-tsgolint',
          'categories.correctness',
          'test/**/*.ts',
          'dist/**',
          'scripts/sandbox/**',
          ...rules,
        ],
        [/Deferred rules/, /FAC-84 records the decision for each rule left off\./, /ghp_/, new RegExp(usersDir)],
      ],
      ['docs/reference/scripts.md', [script, '>=22.18'], [/eslint/i]],
      ['AGENTS.md', ['docs/reference/lint.md'], [/ESLint/]],
      ['CONTEXT.md', ['docs/reference/lint.md'], []],
      ['src/platform/deps.ts', [], [/eslint\.config\.js/]],
      ['docs/.vitepress/config.ts', ['/reference/lint', '/reference/router', '/reference/plan-contract'], []],
    ];

    for (const [file, needles, banned] of checks) {
      const text = readFileSync(join(repoRoot, file), 'utf8');
      for (const needle of needles) {
        expect(text, `${file} has ${needle}`).toContain(needle);
      }
      for (const needle of banned) {
        expect(text, `${file} lacks ${needle}`).not.toMatch(needle);
      }
    }

    const decisions: Array<[string, string]> = [
      ['no-shape-in-symbol-names', 'keep off'],
      ['require-readable-spacing', 'keep off'],
    ];
    const labels = ['enable now', 'enable after ', 'keep off'];
    const lintDocs = readFileSync(join(repoRoot, 'docs/reference/lint.md'), 'utf8');
    for (const [rule, label] of decisions) {
      const rows = lintDocs.split('\n').filter((line) => line.startsWith('|') && line.includes(`\`${rule}\``));
      expect(rows, `${rule} has one table row`).toHaveLength(1);
      expect(rows[0], `${rule} is ${label}`).toContain(label);
      for (const other of labels.filter((candidate) => !label.startsWith(candidate))) {
        expect(rows[0], `${rule} is not ${other}`).not.toContain(other);
      }
    }
    const spreadRows = lintDocs
      .split('\n')
      .filter((line) => line.startsWith('|') && line.includes('`no-conditional-empty-object-spread`'));
    expect(spreadRows).toEqual([]);
    const enabled = [
      'no-unknown-returns',
      'no-unknown-type-aliases',
      'no-unsafe-dictionary-type',
      'no-known-value-widening',
      'no-runtime-typeof',
      'no-unknown-parameters',
    ];
    for (const rule of enabled) {
      const enabledRows = lintDocs.split('\n').filter((line) => line.startsWith('|') && line.includes(`\`${rule}\``));
      expect(enabledRows, `${rule} is enabled, so it has no table row`).toEqual([]);
    }
  });
});
