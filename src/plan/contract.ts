import { isAbsolute } from 'node:path';

import { parse } from 'yaml';

import { isJsonRecord, jsonBool, jsonInt, jsonText, type JsonRecord, type JsonValue } from '../platform/json.js';
import { globProblem, matchesAnyGlob } from '../write-scope/glob.js';

export interface PlanCriterion {
  ac: number;
  text: string;
}

export interface AcCheck {
  ac: number;
  test?: string;
  manual?: string;
}

interface PlanContract {
  allowed_paths: string[];
  deny_paths: string[];
  ac_checks: AcCheck[];
  open_questions: Array<{ question: string; blocking: boolean }>;
}

type PlanValidation =
  | { ok: true; plan: PlanContract; approvable: boolean; questions: readonly string[] }
  | { ok: false; error: string; approvable: false; questions: readonly [] };

const BULLET = /^[ \t]*(?:[-*]|[1-9]\d*[.)])[ \t]+(.*)$/;
const TEST_REF = /^[^:\n]+::[^:\n]+$/;

export function testFile(check: AcCheck): string | undefined {
  const ref = check.test;
  if (ref === undefined) return undefined;
  const splitAt = ref.indexOf('::');
  // A validated test has one "::". A hand-made check without one keeps the whole string.
  return splitAt < 0 ? ref : ref.slice(0, splitAt);
}

export function acCheckText(check: AcCheck): string {
  return check.test ?? check.manual ?? '';
}

function isUsablePath(path: string): boolean {
  if (isAbsolute(path) || path.endsWith('/')) return false;
  return !path.split('/').some((segment) => segment === '..' || segment.includes('*') || segment.includes('?'));
}

const KEYS = ['allowed_paths', 'deny_paths', 'ac_checks', 'open_questions'];

/** Numbers the acceptance criteria of a ticket from 1, one per bullet; text with no bullet is one criterion. */
export function splitCriteria(acceptanceCriteria: string): PlanCriterion[] {
  const lines = acceptanceCriteria.split('\n');
  if (!lines.some((line) => BULLET.test(line))) {
    const text = acceptanceCriteria.trim();
    return text === '' ? [] : [{ ac: 1, text }];
  }
  const texts: string[] = [];
  for (const line of lines) {
    const bullet = BULLET.exec(line);
    if (bullet) {
      texts.push(bullet[1] ?? '');
    } else if (line.trim() !== '' && texts.length > 0) {
      texts[texts.length - 1] += `\n${line}`;
    }
  }
  const criteria: PlanCriterion[] = [];
  for (const raw of texts) {
    const text = raw.trim();
    if (text !== '') criteria.push({ ac: criteria.length + 1, text });
  }
  return criteria;
}

const nonEmpty = (value: JsonValue | undefined): value is string => jsonText.safeParse(value).success && value !== '';
const isError = (plan: PlanContract | string): plan is string => jsonText.safeParse(plan).success;
const unknownKey = (value: JsonRecord, allowed: readonly string[]) =>
  Object.keys(value).find((key) => !allowed.includes(key));

export interface PlanFrontMatterSplit {
  front_matter: string | null;
  body: string;
}

/** Raw YAML between the opening `---\n` and the next line that is exactly `---`. The body is the rest of the file. */
export function splitPlanFrontMatter(markdown: string): PlanFrontMatterSplit {
  // shortcut: CRLF plans do not split front matter; upgrade if a Windows planner is in scope.
  if (!markdown.startsWith('---\n')) return { front_matter: null, body: markdown };
  const lines = markdown.split('\n');
  const end = lines.indexOf('---', 1);
  if (end < 0) return { front_matter: null, body: markdown };
  return {
    front_matter: lines.slice(1, end).join('\n'),
    body: lines.slice(end + 1).join('\n'),
  };
}

/** The front matter of `markdown` as a contract, or the first error (rows 1 to 16 of the contract). */
function readContract(markdown: string): PlanContract | string {
  if (!markdown.startsWith('---\n')) {
    return 'plan.md is missing front matter.';
  }
  const split = splitPlanFrontMatter(markdown);
  if (split.front_matter === null) {
    return 'plan.md front matter is not closed.';
  }
  let front: unknown;
  try {
    front = parse(split.front_matter);
  } catch {
    return 'plan.md front matter is not valid YAML.';
  }
  if (!isJsonRecord(front)) {
    return 'plan.md front matter is not valid YAML.';
  }
  const extra = unknownKey(front, KEYS);
  if (extra !== undefined) {
    return `plan.md front matter has an unknown key ${extra}.`;
  }
  const absent = KEYS.slice(0, 3).find((key) => !Object.hasOwn(front, key));
  if (absent !== undefined) {
    return `plan.md front matter is missing ${absent}.`;
  }
  const { allowed_paths, deny_paths, ac_checks, open_questions = [] } = front;
  if (!Array.isArray(allowed_paths) || allowed_paths.length === 0 || !allowed_paths.every(nonEmpty)) {
    return 'plan.md front matter key allowed_paths must be a non-empty list of strings.';
  }
  if (!Array.isArray(deny_paths) || !deny_paths.every(nonEmpty)) {
    return 'plan.md front matter key deny_paths must be a list of strings.';
  }
  if (!Array.isArray(ac_checks)) {
    return 'plan.md front matter key ac_checks must be a list.';
  }
  const checks: PlanContract['ac_checks'] = [];
  for (const [index, raw] of ac_checks.entries()) {
    const entry = isJsonRecord(raw) ? raw : {};
    const parsedAc = jsonInt.safeParse(entry.ac);
    if (!parsedAc.success || parsedAc.data < 1) {
      return `plan.md ac_checks entry ${index + 1} must name a criterion.`;
    }
    const ac = parsedAc.data;
    const bad = unknownKey(entry, ['ac', 'test', 'manual']);
    if (bad !== undefined) {
      return `plan.md ac_checks entry for criterion ${ac} has an unknown key ${bad}.`;
    }
    const kinds = ['test', 'manual'].filter((key) => Object.hasOwn(entry, key));
    const oneOf = `plan.md ac_checks entry for criterion ${ac} must have exactly one of test or manual.`;
    if (kinds.length !== 1) {
      return oneOf;
    }
    // SAFETY: kinds.length === 1 was just checked, and kinds is filtered from ['test', 'manual'], so kinds[0] is 'test' or 'manual'.
    const kind = kinds[0] as 'test' | 'manual';
    const value = entry[kind];
    if (!nonEmpty(value)) {
      return oneOf;
    }
    if (kind === 'test' && !TEST_REF.test(value)) {
      return `plan.md ac_checks entry for criterion ${ac} test must be "<file>::<name>".`;
    }
    if (kind === 'test') {
      const file = testFile({ ac, test: value });
      if (file !== undefined && !isUsablePath(file)) {
        return `plan.md ac_checks entry for criterion ${ac} test file "${file}" must be a relative path with no ".." segment and no "*" or "?".`;
      }
    }
    checks.push({ ac, [kind]: value });
  }
  if (!Array.isArray(open_questions)) {
    return 'plan.md front matter key open_questions must be a list.';
  }
  const questions: PlanContract['open_questions'] = [];
  for (const [index, raw] of open_questions.entries()) {
    const entry = isJsonRecord(raw) ? raw : {};
    const n = index + 1;
    if (!nonEmpty(entry.question)) {
      return `plan.md open_questions entry ${n} must have a question.`;
    }
    const bad = unknownKey(entry, ['question', 'blocking']);
    if (bad !== undefined) {
      return `plan.md open_questions entry ${n} has an unknown key ${bad}.`;
    }
    const { blocking = false } = entry;
    const parsedBlocking = jsonBool.safeParse(blocking);
    if (!parsedBlocking.success) {
      return `plan.md open_questions entry ${n} key blocking must be a boolean.`;
    }
    questions.push({ question: entry.question, blocking: parsedBlocking.data });
  }
  return { allowed_paths, deny_paths, ac_checks: checks, open_questions: questions };
}

/**
 * Checks `plan.md` against the plan contract: YAML front matter with exactly four keys, no allowed path
 * that matches a protected glob, and one check for every criterion. Pure; the first failure is the only error.
 */
export function validatePlan(input: {
  markdown: string;
  criteria: readonly PlanCriterion[];
  protectedGlobs: readonly string[];
}): PlanValidation {
  const fail = (error: string): PlanValidation => ({ ok: false, error, approvable: false, questions: [] });
  const plan = readContract(input.markdown);
  if (isError(plan)) {
    return fail(plan);
  }
  const unusable = (list: string, entries: readonly string[]): string | undefined => {
    for (const entry of entries) {
      const problem = globProblem(entry);
      if (problem !== undefined) return `plan.md ${list} entry ${problem}.`;
    }
    return undefined;
  };
  const badEntry = unusable('allowed_paths', plan.allowed_paths) ?? unusable('deny_paths', plan.deny_paths);
  if (badEntry !== undefined) return fail(badEntry);
  const protectedPath = plan.allowed_paths.find((path) => matchesAnyGlob(path, input.protectedGlobs));
  if (protectedPath !== undefined) {
    return fail(`plan.md allowed_paths includes ${protectedPath}, which matches a protected glob.`);
  }
  const missing = input.criteria.find(({ ac }) => !plan.ac_checks.some((check) => check.ac === ac));
  if (missing !== undefined) {
    return fail(`plan.md ac_checks has no entry for criterion ${missing.ac} (${missing.text}).`);
  }
  // Extras and repeats passed rows 9 to 12 but are not kept: one first check per known criterion.
  plan.ac_checks = plan.ac_checks.filter(
    (check, index, all) =>
      input.criteria.some(({ ac }) => ac === check.ac) && all.findIndex(({ ac }) => ac === check.ac) === index,
  );
  const questions = plan.open_questions.filter(({ blocking }) => blocking).map(({ question }) => question);
  return { ok: true, plan, approvable: questions.length === 0, questions };
}

export function plannerPrompt(packPath: string): string {
  return [
    `Read the context pack at ${packPath}. It is the only source for the ticket, the gates, the tier and the protected globs.`,
    'Write plan.md in the worktree root. Change no other file.',
    'Start the file with YAML front matter between a line --- and a line ---. The front matter has these keys and no others:',
    'allowed_paths: a non-empty list of paths this plan may change.',
    'deny_paths: a list of paths this plan must not change. An empty list is allowed.',
    'ac_checks: one entry for every acceptance criterion in the pack. An entry is { ac: <number>, test: "<file>::<name>" } or { ac: <number>, manual: "<note>" }, and not both.',
    'open_questions: a list of { question: "<text>", blocking: true } or { question: "<text>", blocking: false }. Omit blocking to mean false. A blocking question means the plan cannot be approved.',
    'An allowed_paths entry must not match a protected glob. Matching is the entry text against the glob. A wider entry such as src/** is not rejected for a protected path, and it does not excuse one.',
    'Every criterion number in the pack needs an ac_checks entry with that ac. Ask a blocking question instead of guessing.',
    '',
    '---',
    'allowed_paths:',
    '  - src/todos.ts',
    'deny_paths: []',
    'ac_checks:',
    '  - ac: 1',
    '    test: "test/todos.test.ts::adds a todo"',
    'open_questions: []',
    '---',
    '',
    '# Goal',
    '',
    'State the goal, the steps and the assumptions in the body.',
  ].join('\n');
}

export function plannerRevisePrompt(packPath: string, changes: string): string {
  return [
    plannerPrompt(packPath),
    '',
    'The current plan.md is already in the worktree. Revise it in place. Apply these changes and no others:',
    changes,
    'Change no other file.',
  ].join('\n');
}

export function plannerRetryPrompt(packPath: string, error: string): string {
  return `${plannerPrompt(packPath)}\n\nThe previous plan.md was rejected: ${error}\nWrite plan.md again and fix that. Change no other file.`;
}
