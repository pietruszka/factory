import { runGit } from '../worktree/git.js';
import type { Grill } from './grill.js';

const UI_STATES = ['empty', 'loading', 'error'] as const;

/** The lines of the file at `commit`. Undefined when it has no line there: no such file, a folder or an empty file. */
function lineCount(env: NodeJS.ProcessEnv, repo: string, commit: string, file: string): number | undefined {
  const found = runGit(env, repo, ['grep', '--no-color', '-z', '-c', '-e', '', commit, '--', `:(literal)${file}`], { profile: 'user' });
  // A folder lists the files in it, so the name has to be the cited one.
  const [name, count] = found.stdout.split('\0');
  return found.ok && name === `${commit}:${file}` ? Number(count) : undefined;
}

/** Every `file:line` citation of the grill that the base commit does not hold, each as written with the reason. */
export function badCitations(env: NodeJS.ProcessEnv, repo: string, commit: string, { answers, defaults }: Grill): string[] {
  const cited = new Map([...answers, ...defaults].flatMap((entry) => entry.citations.map((citation) => [`${citation.file}:${citation.line}`, citation] as const)));
  return [...cited].flatMap(([citation, { file, line }]) => {
    const lines = lineCount(env, repo, commit, file);
    if (lines === undefined) return [`${citation} (no such file, or it is empty)`];
    return line <= lines ? [] : [`${citation} (the file has ${lines} lines)`];
  });
}

/** The UI states that no acceptance criterion names. Risks and out of scope do not count. */
export function missingUiStates({ criteria }: Grill): string[] {
  const written = criteria.map(({ text, how }) => `${text} ${how}`).join('\n');
  return UI_STATES.filter((state) => !new RegExp(`\\b${state}s?\\b`, 'i').test(written));
}
