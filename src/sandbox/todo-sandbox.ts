import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { refused } from '../platform/errors.js';
import { assertNotProtectedFolder, resolveFactoryPaths } from '../platform/paths.js';
import { writeSecureFile } from '../run-folder/files.js';
import { runGit } from '../worktree/git.js';
import { unzipSafely } from './unzip.js';

/** The annotated tags inside the sample's git repo, one starter state each. */
export const SAMPLE_TAGS: readonly string[] = ['todo-v0', 'todo-v1', 'todo-v2'];

export interface UnpackTodoSandboxOptions {
  /** HOME and FACTORY_HOME decide where the sandbox lands (through resolveFactoryPaths). */
  env: NodeJS.ProcessEnv;
  /** The sample tag to leave checked out: todo-v0, todo-v1 or todo-v2. */
  sample: string;
}

export interface TodoSandbox {
  /** Absolute path of the unpacked `todo-app` repo. */
  path: string;
}

export const SANDBOX_DIR = 'todo-app';
const STAGING_DIR = `${SANDBOX_DIR}.unpacking`;
const ZIP_RELATIVE = join('test', 'fixtures', 'sandbox', 'todo-app.zip');
/** The pack inputs. The scripted tickets and the private files are read from here and are not in the zip. */
export const SAMPLE_INPUTS = join('scripts', 'sandbox', 'todo-app');

/** A checked-in file or folder of the sample, found by walking up from this file (it sits in `src/` when run from source, `dist/src/` when built). */
export function checkoutFile(relative: string): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = join(dir, relative);
    if (existsSync(candidate)) return candidate;
    dir = dirname(dir);
  }
  throw refused({
    code: 'sample_fixture_missing',
    message: `The sample fixture ${relative} was not found next to this checkout.`,
    where: relative,
    next: 'Run from a full factory checkout. `npm run sandbox:pack` rebuilds the zip.',
  });
}

/** Runs git in the unpacked repo with no user or system config and no hooks. */
function git(cwd: string, env: NodeJS.ProcessEnv, args: readonly string[]): void {
  const result = runGit(env, cwd, ['-c', 'core.autocrlf=false', ...args], { profile: 'isolated' });
  if (!result.ok) {
    throw new Error(result.stderr || `git ${args.join(' ')} failed`);
  }
}

/** The folders the unpack writes through must be real folders: a symlink could point outside the sandbox root. */
function assertNoSymlink(path: string): void {
  let isLink = false;
  try {
    isLink = lstatSync(path).isSymbolicLink();
  } catch {
    return; // not there yet
  }
  if (isLink) {
    throw refused({
      code: 'sandbox_symlink',
      message: `${path} is a symbolic link. The sandbox does not follow links out of the sandbox root.`,
      where: path,
      next: 'Remove the link, or point FACTORY_HOME at a folder whose cache and sandbox folders are real folders.',
    });
  }
}

/**
 * Unpacks the checked-in zip of the to-do sample's git repo at `<sandbox root>/todo-app` and checks out `sample`
 * (detached). The repo has the tags todo-v0, todo-v1 and todo-v2, no remote and no node_modules; nothing is
 * installed or pushed. An existing sandbox folder is replaced, so two runs end identical. The tree is unpacked
 * beside the target and moved into place, so a failed unpack leaves no half-written sandbox.
 * Throws a FactoryError (exit 2) for an unknown sample, a protected folder, or a symlink in the sandbox path.
 */
export function unpackTodoSandbox(options: UnpackTodoSandboxOptions): TodoSandbox {
  const { env, sample } = options;
  if (!SAMPLE_TAGS.includes(sample)) {
    throw refused({
      code: 'sample_unknown',
      message: `Unknown sample "${sample}".`,
      where: `--sample ${sample}`,
      next: `Use one of: ${SAMPLE_TAGS.join(', ')}.`,
    });
  }
  const { cacheRoot, sandboxRoot } = resolveFactoryPaths(env);
  const path = join(sandboxRoot, SANDBOX_DIR);
  const staging = join(sandboxRoot, STAGING_DIR);

  assertNotProtectedFolder(path, env);
  for (const folder of [cacheRoot, sandboxRoot, path, staging]) {
    assertNoSymlink(folder);
  }
  const zipPath = checkoutFile(ZIP_RELATIVE);

  rmSync(staging, { recursive: true, force: true });
  mkdirSync(sandboxRoot, { recursive: true });
  try {
    unzipSafely({ zipPath, destRoot: staging });
    // The zip carries no index: rebuild it from HEAD (the newest state), then switch to the tag so files that
    // exist only in a newer state are removed.
    git(staging, env, ['reset', '--quiet']);
    git(staging, env, ['checkout', '--quiet', '--force', '--detach', `refs/tags/${sample}`]);
    rmSync(path, { recursive: true, force: true });
    renameSync(staging, path);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return { path };
}

/** The pack input folder of each tag that has private files. */
const PRIVATE_INPUTS = new Map([
  ['todo-v1', 'private'],
  ['todo-v2', 'private-v2'],
]);

/**
 * Writes the private files of a tag to `<private sibling>/<tag>` (D-13), mode 0600: the planted-defect list and the
 * hidden check of todo-v1, the expected differing region of todo-v2. Other tags have none.
 * Nothing in the factory reads them back, so they reach no prompt, sandbox or worktree.
 */
export function writePrivateSeed(env: NodeJS.ProcessEnv, sample: string): void {
  const source = PRIVATE_INPUTS.get(sample);
  if (source === undefined) return;
  const { privateHome } = resolveFactoryPaths(env);
  const inputs = checkoutFile(join(SAMPLE_INPUTS, source));
  const folder = join(privateHome, sample);
  const names = readdirSync(inputs);
  for (const path of [privateHome, folder, ...names.map((name) => join(folder, name))]) assertNoSymlink(path);
  for (const name of names) writeSecureFile(join(folder, name), readFileSync(join(inputs, name), 'utf8'));
}
