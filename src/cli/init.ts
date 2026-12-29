import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { stringify } from 'yaml';

import { findRepoFile, loadGlobalConfig, readRepoFiles } from '../config/load.js';
import { REQUIRED_MODEL_ROLES, renderModelsSectionYaml } from '../config/models.js';
import { normaliseOrigin } from '../config/origin.js';
import {
  STARTER_RISK_TIERS,
  renderStarterGlobalYaml,
  renderStarterRepoYaml,
  type StarterRepoInput,
} from '../config/starter.js';
import { refused } from '../platform/errors.js';
import { isJsonRecord, jsonText } from '../platform/json.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { runGit } from '../worktree/git.js';
import { repoNameFromFile } from './checkout.js';
import type { CommandDef } from './router.js';

const TIERS = ['T0', 'T1', 'T2'] as const;

/** The first lockfile at the checkout root decides: pnpm before yarn before npm, so a leftover package-lock.json hides nothing. */
const MANAGERS = [
  { lock: 'pnpm-lock.yaml', name: 'pnpm', install: 'pnpm install --frozen-lockfile' },
  { lock: 'yarn.lock', name: 'yarn', install: 'yarn install --frozen-lockfile' },
] as const;

/** Script names of `package.json`; empty when the file is missing, unreadable or not an object with a `scripts` object. */
function readScripts(checkout: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8'));
    const scripts = isJsonRecord(parsed) ? parsed.scripts : undefined;
    if (!isJsonRecord(scripts)) return new Set();
    return new Set(Object.entries(scripts).flatMap(([name, value]) => (jsonText.safeParse(value).success ? [name] : [])));
  } catch {
    return new Set();
  }
}

/** Reads the checkout with local git and the file system only. Runs and installs nothing. */
function inferRepoInput(env: NodeJS.ProcessEnv, checkout: string, origin: string | undefined): StarterRepoInput {
  const found = MANAGERS.find(({ lock }) => existsSync(join(checkout, lock)));
  const { name, install } = found ?? ({ name: 'npm', install: 'npm ci' } as const);
  const head = runGit(env, checkout, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { profile: 'isolated' });
  // `origin/feature/foo` -> `feature/foo`; no slash or no origin/HEAD -> main.
  const [, ...branchParts] = (head.ok ? head.stdout : '').split('/');
  const scripts = readScripts(checkout);
  const gate = (script: string): string => `${name} run ${script}`;
  type StarterGates = {
    lint: string;
    typecheck: string;
    test: string;
    build?: string;
    e2e?: string;
  };
  const gates: StarterGates = {
    lint: gate('lint'),
    typecheck: gate('typecheck'),
    test: gate('test'),
  };
  if (scripts.has('build')) gates.build = gate('build');
  if (scripts.has('e2e')) gates.e2e = gate('e2e');
  return {
    match: origin === undefined ? { path: checkout } : { origin },
    base_branch: branchParts.join('/') || 'main',
    package_manager: name,
    install,
    gates,
  };
}

/** `factory init`: writes the starter global and repo config, never over an existing file. */
export const initCommand: CommandDef = {
  description: 'Write a starter global config and a starter repo config.',
  run: ({ cwd }) => {
    const env = process.env;
    const { home, configPath, reposDir } = resolveFactoryPaths(env);

    // A file that does not load stops the command before anything is written.
    const hasGlobal = existsSync(configPath);
    const globalModels = hasGlobal ? loadGlobalConfig({ env }).config.models : undefined;
    const candidates = readRepoFiles(reposDir);

    const top = runGit(env, cwd, ['rev-parse', '--show-toplevel'], { profile: 'user' });
    const checkout = top.ok && top.stdout !== '' ? top.stdout : undefined;

    const written: string[] = [];
    const skipped: string[] = [];
    const notes: string[] = [];
    let modelsSection: string | null = null;
    let tiersSection: string | null = null;
    const toWrite: Array<{ file: string; text: string }> = [];

    if (!hasGlobal) {
      toWrite.push({ file: configPath, text: renderStarterGlobalYaml() });
    } else {
      skipped.push(configPath);
      if (REQUIRED_MODEL_ROLES.some((role) => !globalModels?.[role])) {
        modelsSection = renderModelsSectionYaml();
        notes.push(`Add this models section to ${configPath}:`, modelsSection);
      }
    }

    if (checkout === undefined) {
      notes.unshift(`No repo config was written because ${cwd} is not inside a git checkout.`);
    } else {
      const remote = runGit(env, checkout, ['remote', 'get-url', 'origin'], { profile: 'isolated' });
      const origin = remote.ok && normaliseOrigin(remote.stdout) !== undefined ? remote.stdout : undefined;
      const match = findRepoFile(
        candidates,
        origin === undefined ? undefined : normaliseOrigin(origin),
        checkout,
        reposDir,
      );
      const byName = join(reposDir, `${basename(checkout)}.yaml`);
      // A non-slug folder is refused before any branch writes, including when the file already exists.
      repoNameFromFile(byName);
      if (match) {
        skipped.push(match.parsed.file);
        if (TIERS.some((tier) => (match.repo.risk_tiers?.[tier] ?? []).length === 0)) {
          tiersSection = stringify({ risk_tiers: STARTER_RISK_TIERS });
          notes.push(`Add this risk_tiers section to ${match.parsed.file}:`, tiersSection);
        }
      } else if (existsSync(byName)) {
        skipped.push(byName);
        notes.unshift('That file does not match this checkout.');
      } else {
        toWrite.push({ file: byName, text: renderStarterRepoYaml(inferRepoInput(env, checkout, origin)) });
      }
    }

    for (const { file, text } of toWrite) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text, { encoding: 'utf8', flag: 'wx' }); // wx: never replace a file that appeared meanwhile
      written.push(file);
    }

    const lines = [
      ...written.map((file) => `Wrote ${file}.`),
      ...skipped.map((file) => `Skipped ${file} (already exists).`),
      ...notes,
    ];
    if (written.length === 0) {
      throw refused({
        code: 'init_present',
        message: ['Nothing was written.', ...lines].join('\n'),
        where: home,
        next: 'Edit the existing files. factory init never overwrites a file.',
      });
    }
    return {
      message: lines.join('\n'),
      data: { written, skipped, models_section: modelsSection, risk_tiers_section: tiersSection },
    };
  },
};
