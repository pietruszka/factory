import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { defaultCommands, lookupCommand } from '../../src/cli/router.js';
import { loadConfig, loadGlobalConfig } from '../../src/config/load.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { checkModelsPreflight } from '../../src/preflight/models.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { cleanupTempHomes, makeTempHome } from '../support/temp-home.js';
import { REPO_ROOT } from '../support/todo-sandbox.js';
import { git, snapshotRepo } from '../support/work-repo.js';

const ORIGIN = 'https://github.com/example-org/example-frontend';

const STARTER_TIERS = {
  T0: ['docs/**', '**/*.md', '**/.editorconfig', '**/eslint.config.*', '**/.prettierrc*'],
  T1: ['src/**', 'test/**', 'tests/**'],
  T2: ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', '.github/**'],
};

let previous: { HOME?: string; FACTORY_HOME?: string } = {};

beforeEach(() => {
  previous = { HOME: process.env.HOME, FACTORY_HOME: process.env.FACTORY_HOME };
});

afterEach(() => {
  for (const key of ['HOME', 'FACTORY_HOME'] as const) {
    const value = previous[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  cleanupTempHomes();
});

interface Box {
  home: string;
  factoryHome: string;
  configPath: string;
  reposDir: string;
  checkout: string;
}

/** A temp HOME, a temp FACTORY_HOME inside it (not created) and a disposable checkout. The folder name is the repo name init would write. */
function setup(
  options: { origin?: string | null; files?: Record<string, string>; label?: string; folder?: string } = {},
): Box {
  const home = makeTempHome();
  const label = options.label ?? 'main';
  process.env.HOME = home;
  const factoryHome = join(home, `factory-home-${label}`);
  process.env.FACTORY_HOME = factoryHome;
  const checkout = join(home, `work-${label}`, options.folder ?? 'example-frontend');
  mkdirSync(checkout, { recursive: true });
  git(checkout, 'init', '-q', '-b', 'main');
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) {
    git(checkout, 'remote', 'add', 'origin', origin);
  }
  for (const [name, text] of Object.entries(options.files ?? {})) {
    writeFileSync(join(checkout, name), text);
  }
  return {
    home,
    factoryHome,
    configPath: join(factoryHome, 'config.yaml'),
    reposDir: join(factoryHome, 'repos'),
    checkout,
  };
}

const packageJson = (scripts: Record<string, string>): string => JSON.stringify({ name: 'example', scripts });

const completeGlobal = `version: 1\n\n${renderModelsSectionYaml().trimEnd()}\n`;

const completeRepo = (origin: string): string =>
  [
    'match:',
    `  origin: ${origin}`,
    'base_branch: main',
    'package_manager: npm',
    'install: npm ci',
    'gates:',
    '  lint: npm run lint',
    '  typecheck: npm run typecheck',
    '  test: npm run test',
    'risk_tiers:',
    '  T0:',
    '    - docs/**',
    '  T1:',
    '    - src/**',
    '  T2:',
    '    - package.json',
    '',
  ].join('\n');

const repoWithoutTiers = (origin: string): string =>
  ['match:', `  origin: ${origin}`, 'base_branch: main', 'package_manager: npm', ''].join('\n');

function put(file: string, text: string): void {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
}

const read = (file: string): string => readFileSync(file, 'utf8');

const runInit = (box: Box, ...args: string[]): Promise<CliRun> =>
  runCapture(['init', ...args, '--json'], { cwd: box.checkout });

const first = (run: CliRun) => parseEnvelope(run).errors[0];

describe('factory init', () => {
  test('writes starter global and repo config for a checkout with an origin', async () => {
    const box = setup({
      files: {
        'package-lock.json': '{}\n',
        'package.json': packageJson({ lint: 'x', typecheck: 'x', test: 'x', build: 'x' }),
      },
    });
    expect(lookupCommand(defaultCommands, 'init').description).toBe(
      'Write a starter global config and a starter repo config.',
    );
    git(box.checkout, 'commit', '-q', '--allow-empty', '-m', 'seed');
    const before = snapshotRepo(box.checkout);

    const run = await runInit(box);

    expect(run.exitCode).toBe(0);
    const envelope = parseEnvelope(run);
    expect(envelope.command).toBe('init');
    expect(envelope.ok).toBe(true);
    expect(envelope.exit_code).toBe(0);
    expect(envelope.next_command).toBeNull();
    const repoPath = join(box.reposDir, 'example-frontend.yaml');
    expect((envelope.data as { written: string[] }).written).toEqual([box.configPath, repoPath]);

    const globalText = read(box.configPath);
    const globalParsed = parse(globalText) as Record<string, unknown>;
    expect(Object.keys(globalParsed)).toEqual(['version', 'models']);
    expect(globalParsed.version).toBe(1);
    expect(globalText).toContain(renderModelsSectionYaml().trimEnd());
    for (const literal of ['gpt-5.3-codex-high', 'claude-opus-5-5-high', 'cursor-agent', 'temporary: true']) {
      expect(globalText).toContain(literal);
    }
    expect(globalText).not.toContain('secrets');
    expect(() => loadGlobalConfig({ env: process.env })).not.toThrow();

    const repoParsed = parse(read(repoPath)) as Record<string, unknown>;
    expect(Object.keys(repoParsed)).toEqual([
      'match',
      'base_branch',
      'package_manager',
      'install',
      'gates',
      'risk_tiers',
    ]);
    expect(repoParsed.match).toEqual({ origin: ORIGIN });
    expect(repoParsed.base_branch).toBe('main');
    expect(repoParsed.package_manager).toBe('npm');
    expect(repoParsed.install).toBe('npm ci');
    expect(repoParsed.gates).toEqual({
      lint: 'npm run lint',
      typecheck: 'npm run typecheck',
      test: 'npm run test',
      build: 'npm run build',
    });
    expect(repoParsed.risk_tiers).toEqual(STARTER_TIERS);
    expect(() => loadConfig({ env: process.env, repoPath: box.checkout })).not.toThrow();
    expect(snapshotRepo(box.checkout)).toEqual(before);

    // Plain output, in a second throwaway home.
    const other = setup({ label: 'plain' });
    const plain = await runCapture(['init'], { cwd: other.checkout });
    expect(plain.exitCode).toBe(0);
    expect(plain.stdout).toContain('Wrote');
    expect(plain.stderr).toBe('');
  });

  test('infers path match, branch, package manager, install and gates', async () => {
    // No remote, no package.json, no lockfile.
    const bare = setup({ origin: null, label: 'bare' });
    expect((await runInit(bare)).exitCode).toBe(0);
    const bareRepo = parse(read(join(bare.reposDir, 'example-frontend.yaml'))) as Record<string, unknown>;
    expect(bareRepo.match).toEqual({ path: bare.checkout });
    expect(bareRepo.base_branch).toBe('main');
    expect(bareRepo.package_manager).toBe('npm');
    expect(bareRepo.install).toBe('npm ci');
    expect(bareRepo.gates).toEqual({
      lint: 'npm run lint',
      typecheck: 'npm run typecheck',
      test: 'npm run test',
    });
    expect(() => loadConfig({ env: process.env, repoPath: bare.checkout, originUrl: null })).not.toThrow();

    // origin/HEAD set with local git only.
    const branch = setup({ label: 'branch', files: { 'readme.txt': 'one\n' } });
    git(branch.checkout, 'add', 'readme.txt');
    git(branch.checkout, 'commit', '-q', '-m', 'one');
    git(branch.checkout, 'update-ref', 'refs/remotes/origin/release', 'HEAD');
    git(branch.checkout, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/release');
    expect((await runInit(branch)).exitCode).toBe(0);
    const branchRepo = parse(read(join(branch.reposDir, 'example-frontend.yaml'))) as Record<string, unknown>;
    expect(branchRepo.base_branch).toBe('release');

    // pnpm wins over a leftover package-lock.json; a missing lint script still gets the pnpm command.
    const pnpm = setup({
      label: 'pnpm',
      files: {
        'pnpm-lock.yaml': 'lockfileVersion: 9\n',
        'package-lock.json': '{}\n',
        'package.json': packageJson({ test: 'x', e2e: 'x' }),
      },
    });
    expect((await runInit(pnpm)).exitCode).toBe(0);
    const pnpmRepo = parse(read(join(pnpm.reposDir, 'example-frontend.yaml'))) as Record<string, unknown>;
    expect(pnpmRepo.package_manager).toBe('pnpm');
    expect(pnpmRepo.install).toBe('pnpm install --frozen-lockfile');
    expect(pnpmRepo.gates).toEqual({
      lint: 'pnpm run lint',
      typecheck: 'pnpm run typecheck',
      test: 'pnpm run test',
      e2e: 'pnpm run e2e',
    });

    // yarn only.
    const yarn = setup({
      label: 'yarn',
      files: { 'yarn.lock': '# yarn\n', 'package.json': packageJson({ lint: 'x' }) },
    });
    expect((await runInit(yarn)).exitCode).toBe(0);
    const yarnText = read(join(yarn.reposDir, 'example-frontend.yaml'));
    const yarnRepo = parse(yarnText) as Record<string, unknown>;
    expect(yarnRepo.package_manager).toBe('yarn');
    expect(yarnRepo.install).toBe('yarn install --frozen-lockfile');
    expect((yarnRepo.gates as Record<string, string>).lint).toBe('yarn run lint');
    expect(yarnText).toContain('shortcut: Yarn Berry wants --immutable; upgrade when the schema splits yarn versions.');
  });

  test('gates keep lint, typecheck, test, then build, then e2e', async () => {
    const box = setup({
      label: 'gates',
      files: {
        'package-lock.json': '{}\n',
        'package.json': packageJson({ lint: 'x', typecheck: 'x', test: 'x', build: 'x', e2e: 'x' }),
      },
    });

    expect((await runInit(box)).exitCode).toBe(0);

    const gates = parse(read(join(box.reposDir, 'example-frontend.yaml'))).gates;
    expect(gates).toEqual({
      lint: 'npm run lint',
      typecheck: 'npm run typecheck',
      test: 'npm run test',
      build: 'npm run build',
      e2e: 'npm run e2e',
    });
    expect(Object.keys(gates)).toEqual(['lint', 'typecheck', 'test', 'build', 'e2e']);
  });

  test('does not overwrite an existing file', async () => {
    const repoFile = (box: Box, name = 'example-frontend.yaml') => join(box.reposDir, name);

    // Matching repo file present, global missing.
    const a = setup({ label: 'a' });
    put(repoFile(a), completeRepo(ORIGIN));
    const aBefore = read(repoFile(a));
    const aRun = await runInit(a);
    expect(aRun.exitCode).toBe(0);
    expect(read(repoFile(a))).toBe(aBefore);
    expect(existsSync(a.configPath)).toBe(true);

    // Global present and complete, repo missing.
    const b = setup({ label: 'b' });
    put(b.configPath, completeGlobal);
    const bRun = await runInit(b);
    expect(bRun.exitCode).toBe(0);
    expect(read(b.configPath)).toBe(completeGlobal);
    expect(existsSync(repoFile(b))).toBe(true);

    // Both present and complete.
    const c = setup({ label: 'c' });
    put(c.configPath, completeGlobal);
    put(repoFile(c), completeRepo(ORIGIN));
    const cRun = await runInit(c);
    expect(cRun.exitCode).toBe(2);
    expect(first(cRun)?.code).toBe('init_present');
    expect(parseEnvelope(cRun).next_command).toBeNull();
    expect(parseEnvelope(cRun).message.startsWith('Nothing was written.')).toBe(true);
    expect(read(c.configPath)).toBe(completeGlobal);
    expect(read(repoFile(c))).toBe(completeRepo(ORIGIN));

    // Global without models: bytes stay, the models section is printed.
    const d = setup({ label: 'd' });
    put(d.configPath, 'version: 1\n');
    const dRun = await runInit(d);
    expect(dRun.exitCode).toBe(0);
    expect(read(d.configPath)).toBe('version: 1\n');
    expect((parse(read(d.configPath)) as Record<string, unknown>).models).toBeUndefined();
    expect(parseEnvelope(dRun).message).toContain('gpt-5.3-codex-high');
    expect(existsSync(repoFile(d))).toBe(true);

    // Matching repo file without risk_tiers: bytes stay, the starter tiers are printed.
    const e = setup({ label: 'e' });
    put(repoFile(e), repoWithoutTiers(ORIGIN));
    const eRun = await runInit(e);
    expect(eRun.exitCode).toBe(0);
    expect(read(repoFile(e))).toBe(repoWithoutTiers(ORIGIN));
    expect(parseEnvelope(eRun).message).toContain('T0:');
    expect(parseEnvelope(eRun).message).toContain('docs/**');

    // A differently named file matches the origin: no second file.
    const f = setup({ label: 'f' });
    put(repoFile(f, 'other.yaml'), completeRepo(ORIGIN));
    const fRun = await runInit(f);
    expect(fRun.exitCode).toBe(0);
    expect(existsSync(repoFile(f))).toBe(false);
    expect(read(repoFile(f, 'other.yaml'))).toBe(completeRepo(ORIGIN));

    // The basename file belongs to another origin and nothing else matches.
    const g = setup({ label: 'g' });
    const otherOrigin = 'https://github.com/example-org/other-frontend';
    put(g.configPath, completeGlobal);
    put(repoFile(g), completeRepo(otherOrigin));
    const gRun = await runInit(g);
    expect(gRun.exitCode).toBe(2);
    expect(parseEnvelope(gRun).message).toContain('That file does not match this checkout.');
    expect(read(repoFile(g))).toBe(completeRepo(otherOrigin));
    expect(readdirSync(g.reposDir)).toEqual(['example-frontend.yaml']);

    // --force is an unknown flag and a positional is a usage error. Nothing is created.
    const h = setup({ label: 'h' });
    const forced = await runInit(h, '--force');
    expect(forced.exitCode).toBe(2);
    expect(first(forced)?.code).toBe('unknown_flag');
    expect(parseEnvelope(forced).next_command).toBe('factory help');
    expect(existsSync(h.factoryHome)).toBe(false);
    const extra = await runInit(h, 'extra');
    expect(extra.exitCode).toBe(2);
    expect(first(extra)?.code).toBe('invalid_usage');
    expect(parseEnvelope(extra).next_command).toBe('factory help');
    expect(existsSync(h.factoryHome)).toBe(false);

    // A global file that does not parse stops the command before anything is written.
    const i = setup({ label: 'i' });
    put(i.configPath, '{');
    const iRun = await runInit(i);
    expect(iRun.exitCode).toBe(2);
    expect(first(iRun)?.code).toBe('yaml_invalid');
    expect(read(i.configPath)).toBe('{');
    expect(existsSync(i.reposDir)).toBe(false);
  });

  test('points the four refusals at factory init', async () => {
    // No config.yaml.
    const noConfig = setup({ label: 'noconfig' });
    const missing = await runCapture(['plan', 'FE-123', '--json'], { cwd: noConfig.checkout });
    expect(missing.exitCode).toBe(2);
    expect(first(missing)?.code).toBe('config_missing');
    expect(first(missing)?.next).toBe(
      `Run \`factory init\` from the work-repo checkout to write ${noConfig.configPath}.`,
    );
    expect(parseEnvelope(missing).next_command).toBe('factory init');
    expect(existsSync(join(noConfig.factoryHome, 'factory.db'))).toBe(false);

    // Global present, no repo file.
    const noRepo = setup({ label: 'norepo' });
    put(noRepo.configPath, 'version: 1\n');
    const repoMissing = await runCapture(['plan', 'FE-123', '--json'], { cwd: noRepo.checkout });
    expect(first(repoMissing)?.code).toBe('repo_config_missing');
    expect(first(repoMissing)?.next).toBe(
      `Run \`factory init\` from the work-repo checkout to write ${join(noRepo.reposDir, 'example-frontend.yaml')}.`,
    );
    expect(parseEnvelope(repoMissing).next_command).toBe('factory init');

    // Global and repo file, no models.
    const noModels = setup({ label: 'nomodels' });
    put(noModels.configPath, 'version: 1\n');
    put(join(noModels.reposDir, 'example-frontend.yaml'), completeRepo(ORIGIN));
    const modelMissing = await runCapture(['plan', 'FE-123', '--json'], { cwd: noModels.checkout });
    expect(modelMissing.exitCode).toBe(2);
    expect(first(modelMissing)?.code).toBe('model_missing');
    expect(first(modelMissing)?.message).toBe('No planner model is configured.');
    expect(first(modelMissing)?.next).toBe(
      'Run `factory init` from the work-repo checkout to add the starter models section. See docs/reference/factory-config.md.',
    );
    expect(parseEnvelope(modelMissing).next_command).toBe('factory init');

    // Preflight: every role that is missing says how to add it. No live catalog is read.
    const roleErrors = checkModelsPreflight({}, {}).filter((error) => error.code === 'missing_role');
    expect(roleErrors).toHaveLength(4);
    for (const error of roleErrors) {
      expect(error.next).toBe('Run `factory init` from the work-repo checkout to add the missing models section.');
    }

    // The sentence the router will use for an empty or missing risk_tiers.
    const { ROUTE_REFUSED_RISK_TIERS_NEXT } = await import('../../src/config/init-next.js');
    expect(ROUTE_REFUSED_RISK_TIERS_NEXT).toBe(
      'Run `factory init` from the work-repo checkout to write starter risk_tiers.',
    );
  });

  test('writes nothing when the path guard refuses', async () => {
    const box = setup({ label: 'guard' });
    process.env.FACTORY_HOME = join(box.home, 'Documents', 'no-home');
    const protectedRun = await runInit(box);
    expect(protectedRun.exitCode).toBe(2);
    expect(first(protectedRun)?.code).toBe('protected_folder');
    expect(existsSync(join(box.home, 'Documents', 'no-home'))).toBe(false);

    process.env.FACTORY_HOME = 'factory-home';
    const relativeRun = await runCapture(['init', '--json'], { cwd: box.home });
    expect(relativeRun.exitCode).toBe(2);
    expect(first(relativeRun)?.code).toBe('factory_home_relative');
    expect(existsSync(join(box.home, 'factory-home'))).toBe(false);
  });

  test('writes the global file when the folder is not a git checkout', async () => {
    const box = setup({ label: 'nocheckout' });
    const run = await runCapture(['init', '--json'], { cwd: box.home });
    expect(run.exitCode).toBe(0);
    expect(() => loadGlobalConfig({ env: process.env })).not.toThrow();
    expect(existsSync(box.reposDir)).toBe(false);
    expect(parseEnvelope(run).message).toContain('not inside a git checkout');

    const again = setup({ label: 'nocheckout-again' });
    put(again.configPath, 'version: 1\n');
    const second = await runCapture(['init', '--json'], { cwd: again.home });
    expect(second.exitCode).toBe(2);
    expect(first(second)?.code).toBe('init_present');
    expect(read(again.configPath)).toBe('version: 1\n');
    expect(parseEnvelope(second).message).toContain('gpt-5.3-codex-high');
    expect(existsSync(again.reposDir)).toBe(false);
  });

  test('starter docs match the renderer and name factory init', async () => {
    const docs = readFileSync(join(REPO_ROOT, 'docs', 'reference', 'factory-config.md'), 'utf8');
    const start = docs.indexOf('## Starter config');
    expect(start).toBeGreaterThanOrEqual(0);
    const rest = docs.slice(start + 3);
    const next = rest.indexOf('\n## ');
    const section = next === -1 ? rest : rest.slice(0, next);
    const fences = [...section.matchAll(/```yaml\n([\s\S]*?)```/g)].map((match) => match[1] as string);
    expect(fences).toHaveLength(2);

    // The samples are what the command writes for this checkout.
    const box = setup({
      label: 'docs',
      files: {
        'package-lock.json': '{}\n',
        'package.json': packageJson({ lint: 'x', typecheck: 'x', test: 'x' }),
      },
    });
    expect((await runInit(box)).exitCode).toBe(0);
    expect(fences[0]).toBe(read(box.configPath));
    expect(fences[1]).toBe(read(join(box.reposDir, 'example-frontend.yaml')));

    expect(fences[0]).toContain(renderModelsSectionYaml().trimEnd());
    expect(fences[0]).toContain('gpt-5.3-codex-high');
    expect(fences[0]).toContain('claude-opus-5-5-high');
    expect(fences[1]).toContain(`origin: ${ORIGIN}`);
    expect(fences[1]).toContain('install: npm ci');
    for (const glob of Object.values(STARTER_TIERS).flat()) {
      expect(fences[1]).toContain(glob);
    }
    expect(section).toContain('route_refused');
    expect(section).toContain('Run `factory init` from the work-repo checkout to write starter risk_tiers.');
    expect(section).not.toContain('/Users');
    expect(section).not.toContain('ghp_');

    const cli = readFileSync(join(REPO_ROOT, 'docs', 'reference', 'cli.md'), 'utf8');
    expect(cli).toContain('`init`');
    expect(cli).toContain('init_present');
    const index = readFileSync(join(REPO_ROOT, 'docs', 'index.md'), 'utf8');
    expect(index).toContain('init');
  });

  test('a checkout folder named My App is refused as repo_name_invalid and writes no file', async () => {
    const box = setup({ folder: 'My App', label: 'space' });

    const run = await runInit(box);

    expect(run.exitCode).toBe(2);
    expect(parseEnvelope(run).command).toBe('init');
    expect(parseEnvelope(run).errors).toEqual([
      {
        code: 'repo_name_invalid',
        message:
          'The repo name "My App" comes from "My App.yaml", which is not a slug. Rename it to a slug, for example "my-app.yaml".',
        where: join(box.reposDir, 'My App.yaml'),
        next: 'Use letters, digits, ".", "_" or "-" only, and not "." or "..".',
      },
    ]);
    expect(existsSync(box.reposDir)).toBe(false);
    expect(existsSync(box.configPath)).toBe(false);
  });

  test('a checkout folder named my.app, my_app or my-app is written as that repo file', async () => {
    const folders = ['my.app', 'my_app', 'my-app'] as const;
    const outcomes = [];
    for (const folder of folders) {
      const box = setup({ folder, label: folder });
      const run = await runInit(box);
      const written = (parseEnvelope(run).data as { written?: string[] } | undefined)?.written;
      outcomes.push({
        folder,
        exitCode: run.exitCode,
        repoFile: written?.includes(join(box.reposDir, `${folder}.yaml`)) ? `${folder}.yaml` : null,
      });
      expect(written).toEqual([box.configPath, join(box.reposDir, `${folder}.yaml`)]);
    }
    expect(outcomes).toEqual([
      { folder: 'my.app', exitCode: 0, repoFile: 'my.app.yaml' },
      { folder: 'my_app', exitCode: 0, repoFile: 'my_app.yaml' },
      { folder: 'my-app', exitCode: 0, repoFile: 'my-app.yaml' },
    ]);
  });
});
