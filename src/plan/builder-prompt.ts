import { acCheckText, evidenceLines, type AcCheck, type PlanEvidence, type PlanRepro } from './contract.js';

interface BuilderPromptOptions {
  planPath: string;
  packPath: string;
  allowedPaths: readonly string[];
  denyPaths: readonly string[];
  frozenTests?: readonly string[];
  /** Flow E: the confirmed reproduction. `path` holds the command and the failing output. */
  failing?: { test: string; path: string } | undefined;
  part?: PromptPart | undefined;
}

/** The part to build, when the plan has several. */
interface PromptPart {
  part: number;
  parts: ReadonlyArray<{ title: string; goal: string }>;
  checks: readonly AcCheck[];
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
  /** Criteria mapped to other tests in the same file. The file is frozen afterwards, so they are written now. */
  others: readonly TestsPromptCriterion[];
  /** The attempt before this one, when it did not reproduce the bug. `path` holds its command and output. */
  previous?: { result: string; path: string } | undefined;
  evidence?: PlanEvidence | undefined;
}

/** What the current part is, and that the others are not this step's work. */
function partLines({ part, parts, checks }: PromptPart): string[] {
  const own = parts[part - 1];
  const done = parts.slice(0, part - 1).map(({ title }, index) => `${index + 1}. ${title}`);
  return [
    `Build only part ${part} of ${parts.length}: ${own?.title}. Goal: ${own?.goal}`,
    'Criteria of this part:',
    ...checks.map((check) => `criterion ${check.ac}: ${acCheckText(check)}`),
    done.length === 0 ? 'No part is committed yet.' : `Already built and committed: ${done.join('; ')}.`,
    ...(part < parts.length ? ['Do not start the later parts. Each has its own step.'] : []),
  ];
}

/** The builder's one prompt. The plan file is the run-folder `plan.md`, outside the worktree. */
export function builderPrompt(options: BuilderPromptOptions): string {
  const lines = [
    `Read the approved plan at ${options.planPath}. It is outside the worktree.`,
    `Read the context pack at ${options.packPath}.`,
    `Allowed paths: ${options.allowedPaths.join(', ')}.`,
    `Denied paths: ${options.denyPaths.length === 0 ? 'none' : options.denyPaths.join(', ')}.`,
  ];
  if (options.part !== undefined) lines.push(...partLines(options.part));
  const frozen = options.frozenTests ?? [];
  if (frozen.length > 0) lines.push(`Frozen tests (read-only, make them pass): ${frozen.join(', ')}.`);
  if (options.failing !== undefined) {
    lines.push(`Fix the bug that ${options.failing.test} reproduces. Its failing output is in ${options.failing.path}.`);
  }
  lines.push('Change only allowed paths, write no plan.md in the worktree.');
  if (options.failing !== undefined) {
    lines.push(
      'When the fix is done, end your reply with JSON only:',
      '{"root_cause":"why the bug happened"}',
      'root_cause is one paragraph of 1 to 600 characters with no line break.',
    );
  }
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
export function reproPrompt({ planPath, packPath, repro, file, others, previous, evidence }: ReproPromptOptions): string {
  const lines = [
    `Read the approved plan at ${planPath}. It is outside the worktree.`,
    `Read the context pack at ${packPath}.`,
    `Write the test ${repro.test}. It must reproduce the bug: ${repro.approach}`,
    `Expected failure: ${repro.expected_failure}`,
    `Change only ${file}. Do not fix the bug, change no existing test and write no plan.md.`,
    'The test must compile and must fail on the current code because of the bug.',
  ];
  if (evidence !== undefined) lines.push(...evidenceLines(evidence));
  if (others.length > 0) {
    lines.push('Also write these acceptance tests in the same file. The file is frozen afterwards.');
    for (const other of others) lines.push(`criterion ${other.ac}: ${other.ref}`);
  }
  if (previous !== undefined) {
    lines.push(`The previous attempt did not reproduce the bug: ${previous.result}. Its command and output are in ${previous.path}.`);
  }
  return lines.join('\n');
}
