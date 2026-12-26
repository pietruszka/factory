import type { PlanRepro } from './contract.js';

interface BuilderPromptOptions {
  planPath: string;
  packPath: string;
  allowedPaths: readonly string[];
  denyPaths: readonly string[];
  frozenTests?: readonly string[];
}

interface TestsPromptCriterion {
  ac: number;
  ref: string;
}

interface TestsPromptOptions {
  planPath: string;
  packPath: string;
  tests: readonly TestsPromptCriterion[];
}

interface ReproPromptOptions {
  planPath: string;
  packPath: string;
  repro: PlanRepro;
  file: string;
  /** The attempt before this one, when it did not reproduce the bug. `path` holds its command and output. */
  previous?: { result: string; path: string } | undefined;
}

/** The builder's one prompt. The plan file is the run-folder `plan.md`, outside the worktree. */
export function builderPrompt(options: BuilderPromptOptions): string {
  const lines = [
    `Read the approved plan at ${options.planPath}. It is outside the worktree.`,
    `Read the context pack at ${options.packPath}.`,
    `Allowed paths: ${options.allowedPaths.join(', ')}.`,
    `Denied paths: ${options.denyPaths.length === 0 ? 'none' : options.denyPaths.join(', ')}.`,
  ];
  const frozen = options.frozenTests ?? [];
  if (frozen.length > 0) lines.push(`Frozen tests (read-only, make them pass): ${frozen.join(', ')}.`);
  lines.push('Change only allowed paths, write no plan.md in the worktree.');
  return lines.join('\n');
}

/** The `write_tests` prompt: the mapped files only, frozen afterwards. */
export function testsPrompt({ planPath, packPath, tests }: TestsPromptOptions): string {
  const lines = [
    `Read the approved plan at ${planPath}. It is outside the worktree.`,
    `Read the context pack at ${packPath}.`,
    'Write only the test files listed below. Write no code under test and no plan.md.',
    'These files are frozen afterwards.',
  ];
  for (const test of tests) lines.push(`criterion ${test.ac}: ${test.ref}`);
  return lines.join('\n');
}

/** The `write_repro` prompt: one new test that must fail on the unchanged source. */
export function reproPrompt({ planPath, packPath, repro, file, previous }: ReproPromptOptions): string {
  const lines = [
    `Read the approved plan at ${planPath}. It is outside the worktree.`,
    `Read the context pack at ${packPath}.`,
    `Write the test ${repro.test}. It must reproduce the bug: ${repro.approach}`,
    `Expected failure: ${repro.expected_failure}`,
    `Change only ${file}. Do not fix the bug, change no other test and write no plan.md.`,
    'The test must compile and must fail on the current code because of the bug.',
  ];
  if (previous !== undefined) {
    lines.push(`The previous attempt did not reproduce the bug: ${previous.result}. Its command and output are in ${previous.path}.`);
  }
  return lines.join('\n');
}
