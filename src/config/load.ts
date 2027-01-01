import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import type { z } from 'zod';

import { FactoryError, refused } from '../platform/errors.js';
import { isJsonRecord, jsonNumber, jsonText } from '../platform/json.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { runGit } from '../worktree/git.js';
import { FACTORY_INIT_COMMAND, configMissingNext, repoConfigMissingNext } from './init-next.js';
import { normaliseOrigin, samePath } from './origin.js';
import {
  GlobalFileSchema,
  MergedConfigSchema,
  RepoFileSchema,
  type Config,
  type PartialConfig,
  type RepoFile,
} from './schema.js';
import { assertNoSecrets } from './secrets.js';
import { readYamlConfig, type YamlConfig } from './yaml.js';

export interface LoadOptions {
  env: NodeJS.ProcessEnv;
  repoPath: string;
  /** Overrides the git origin. `null` means the repo has no origin. */
  originUrl?: string | null;
}

export interface LoadedGlobalConfig {
  file: string;
  config: PartialConfig;
}

export interface LoadedConfig {
  config: Config;
  hash: { algorithm: 'sha256'; digest: string };
  files: { global: string; repo: string };
}

type PlainValue = undefined | null | boolean | number | string | PlainValue[] | { [key: string]: PlainValue };

interface Plain {
  [key: string]: PlainValue;
}

/** Never in a snapshot, at any depth: tools write caches there. A repo cannot turn it off. */
const NODE_MODULES = '**/node_modules/**';

/** Values used when neither file sets a key (FR-9 caps, estimates). */
const DEFAULTS = {
  version: 1,
  models: {},
  caps: {
    A: { usd: 5, minutes: 30, fix_loops: 2 },
    C: { usd: 5, minutes: 30, fix_loops: 2 },
    E: { usd: 6, minutes: 45, fix_loops: 2 },
    F: { usd: 2, minutes: 15, fix_loops: 2 },
    H: { usd: 2, minutes: 15, fix_loops: 2 },
  },
  rate_table: {},
  secrets: {},
  inspector: { host: '127.0.0.1', port: 0 },
  dev_harness: { repeats: 3 },
  gates: {},
  protected_globs: [],
  forbidden_globs: [],
  role_write_globs: {},
  risk_tiers: {},
  snapshot_ignore: [],
  pr_labels: [],
  gates_cwd: '.',
  timing_sensitive_repeats: 3,
  timing_sensitive_globs: [],
};

/** Objects merge key by key; arrays and scalars in `over` replace the ones in `base`. */
function deepMerge(base: Plain, over: Plain): Plain {
  const merged: Plain = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const current = merged[key];
    merged[key] = isJsonRecord(value) && isJsonRecord(current) ? deepMerge(current, value) : value;
  }
  return merged;
}

function invalid(file: string, line: number, message: string, next: string): FactoryError {
  return new FactoryError({ code: 'config_invalid', message, where: `${file}:${line}`, next, exitCode: 2 });
}

interface ParsedFile {
  file: string;
  doc: YamlConfig;
  value: Plain;
}

function parseFile(file: string): ParsedFile {
  const doc = readYamlConfig({ file, bytes: readFileSync(file) });
  if (doc.value !== null && !isJsonRecord(doc.value)) {
    throw invalid(file, 1, 'The config file must be a mapping of keys to values.', 'Start the file with `key: value` lines.');
  }
  assertNoSecrets({ file, value: doc.value, lineOf: (path) => doc.lineOf(path) });
  return { file, doc, value: doc.value ?? {} };
}

/** Zod's first issue as a key path, a message and the YAML line of that key. */
function describeIssue(issue: z.core.$ZodIssue) {
  const path = issue.path.map((part) => {
    const segment = jsonText.or(jsonNumber).safeParse(part);
    return segment.success ? segment.data : String(part);
  });
  if (issue.code === 'unrecognized_keys') {
    const key = issue.keys[0] ?? '';
    return { path: [...path, key], message: `Unknown key "${[...path, key].join('.')}".` };
  }
  const key = path.join('.');
  if (issue.code === 'invalid_type' && issue.message.includes('received undefined')) {
    return { path, message: `Missing required key "${key}".` };
  }
  return { path, message: `Invalid value for "${key}": ${issue.message}.` };
}

function validate<T>(schema: z.ZodType, parsed: ParsedFile, input: Plain): T {
  const result = schema.safeParse(input);
  if (result.success) {
    // SAFETY: safeParse succeeded for schema, and callers pass the T that schema describes.
    return result.data as T;
  }
  const issue = result.error.issues[0];
  if (!issue) {
    throw invalid(parsed.file, 1, 'The config is invalid.', 'Fix the config file.');
  }
  const { path, message } = describeIssue(issue);
  throw invalid(
    parsed.file,
    parsed.doc.lineOf(path),
    message,
    'Fix that key in the config file. See docs/reference/factory-config.md for the allowed keys and values.',
  );
}

function readGlobal(env: NodeJS.ProcessEnv) {
  const { configPath } = resolveFactoryPaths(env);
  if (!existsSync(configPath)) {
    throw new FactoryError({
      code: 'config_missing',
      message: 'The factory config file does not exist.',
      where: configPath,
      next: configMissingNext(configPath),
      nextCommand: FACTORY_INIT_COMMAND,
      exitCode: 2,
    });
  }
  const parsed = parseFile(configPath);
  return { parsed, config: validate<PartialConfig>(GlobalFileSchema, parsed, parsed.value) };
}

/** Reads and validates `<home>/config.yaml` on its own. Writes nothing. */
export function loadGlobalConfig(options: { env: NodeJS.ProcessEnv }): LoadedGlobalConfig {
  const { parsed, config } = readGlobal(options.env);
  return { file: parsed.file, config };
}

/** `caps.<flow>.fix_loops` from the built-in defaults, overridden by the global file. A missing file is the default. */
export function fixLoopCap(env: NodeJS.ProcessEnv, flow: string | null): number | null {
  if (flow !== 'A' && flow !== 'C' && flow !== 'E' && flow !== 'F' && flow !== 'H') return null;
  const fallback = DEFAULTS.caps[flow].fix_loops;
  if (!existsSync(resolveFactoryPaths(env).configPath)) return fallback;
  return loadGlobalConfig({ env }).config.caps?.[flow]?.fix_loops ?? fallback;
}

interface RepoCandidate {
  parsed: ParsedFile;
  repo: RepoFile;
}

/** Every `repos/*.yaml`, parsed and validated. The first file that does not load throws. */
export function readRepoFiles(reposDir: string): RepoCandidate[] {
  if (!existsSync(reposDir)) {
    return [];
  }
  return readdirSync(reposDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.yaml'))
    .map((entry) => entry.name)
    .sort()
    .map((name) => {
      const parsed = parseFile(join(reposDir, name));
      return { parsed, repo: validate<RepoFile>(RepoFileSchema, parsed, parsed.value) };
    });
}

/** The `origin` remote URL of the git repo at `repoPath`, or undefined when there is none. */
function readGitOrigin(repoPath: string, env: NodeJS.ProcessEnv): string | undefined {
  const result = runGit(env, repoPath, ['remote', 'get-url', 'origin'], { profile: 'isolated' });
  return result.ok && result.stdout !== '' ? result.stdout : undefined;
}

/** Origin match wins over path match. More than one match in the winning group is refused; none is undefined. */
export function findRepoFile(
  candidates: RepoCandidate[],
  origin: string | undefined,
  repoPath: string,
  reposDir: string,
): RepoCandidate | undefined {
  const byOrigin = candidates.filter(
    ({ repo }) =>
      origin !== undefined && repo.match.origin !== undefined && normaliseOrigin(repo.match.origin) === origin,
  );
  const byPath = candidates.filter(
    ({ repo }) => repo.match.path !== undefined && samePath(repo.match.path, repoPath),
  );
  const matches = byOrigin.length > 0 ? byOrigin : byPath;

  const [only, ...others] = matches;
  if (only && others.length === 0) {
    return only;
  }
  if (only) {
    throw refused({
      code: 'repo_config_ambiguous',
      message: `More than one repo config matches ${repoPath}: ${matches.map(({ parsed }) => parsed.file).join(', ')}.`,
      where: reposDir,
      next: 'Keep one file for this repo, or change match.origin or match.path so only one file matches.',
    });
  }
  return undefined;
}

function chooseRepoFile(
  candidates: RepoCandidate[],
  origin: string | undefined,
  repoPath: string,
  reposDir: string,
): RepoCandidate {
  const found = findRepoFile(candidates, origin, repoPath, reposDir);
  if (found) {
    return found;
  }
  throw refused({
    code: 'repo_config_missing',
    message: `No repo config matches ${repoPath}.`,
    where: reposDir,
    next: repoConfigMissingNext(join(reposDir, `${basename(repoPath)}.yaml`)),
    nextCommand: FACTORY_INIT_COMMAND,
  });
}

/** Keys sorted recursively, no insignificant whitespace. The hash input, so key order never matters. */
function canonicalJson(value: PlainValue): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (isJsonRecord(value)) {
    const entries = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Reads global and per-repo config, merges them over the defaults and validates the result. Writes nothing. */
export function loadConfig(options: LoadOptions): LoadedConfig {
  const paths = resolveFactoryPaths(options.env);
  const global = readGlobal(options.env);
  const candidates = readRepoFiles(paths.reposDir);
  let { originUrl } = options;
  // The git call is only worth it when a file matches by origin.
  if (originUrl === undefined && candidates.some(({ repo }) => repo.match.origin !== undefined)) {
    originUrl = readGitOrigin(options.repoPath, options.env);
  }
  const origin = originUrl === null || originUrl === undefined ? undefined : normaliseOrigin(originUrl);

  const found = chooseRepoFile(candidates, origin, options.repoPath, paths.reposDir);

  // `match` only selects the file. It is not a setting, so it stays out of the merged config and the hash.
  const repoSettings = Object.fromEntries(Object.entries(found.repo).filter(([key]) => key !== 'match'));
  const merged = deepMerge(deepMerge(structuredClone(DEFAULTS), global.config), repoSettings);
  // Union only this list, after the file merge. A repo cannot turn the builtin glob off.
  const listed = Array.isArray(merged.snapshot_ignore) ? merged.snapshot_ignore : [];
  merged.snapshot_ignore = [NODE_MODULES, ...listed.filter((item) => item !== NODE_MODULES)];
  const config = validate<Config>(MergedConfigSchema, found.parsed, merged);

  return {
    config,
    hash: { algorithm: 'sha256', digest: createHash('sha256').update(canonicalJson(config), 'utf8').digest('hex') },
    files: { global: global.parsed.file, repo: found.parsed.file },
  };
}
