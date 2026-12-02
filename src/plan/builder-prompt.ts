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
