import { runGit } from '../worktree/git.js';

/** The lists `renderDecisions` writes. A path holds no backtick: the grill schema refuses one. */
const CITED = /(?:Evidence|Precedent): ((?:`[^`]+:\d+`(?:, )?)+)/g;
const UI_STATES = ['empty', 'loading', 'error'] as const;

/** The lines of the file at `commit`. Undefined when it has no line there: no such file, a folder or an empty file. */
function lineCount(env: NodeJS.ProcessEnv, repo: string, commit: string, file: string): number | undefined {
  const found = runGit(env, repo, ['grep', '--no-color', '-z', '-c', '-e', '', commit, '--', `:(literal)${file}`], { profile: 'user' });
  // A folder lists the files in it, so the name has to be the cited one.
  const [name, count] = found.stdout.split('\0');
  return found.ok && name === `${commit}:${file}` ? Number(count) : undefined;
}

/** Every `file:line` citation of `decisions.md` that the base commit does not hold, each as written with the reason. */
export function badCitations(env: NodeJS.ProcessEnv, repo: string, commit: string, decisions: string): string[] {
  const cited = new Set([...decisions.matchAll(CITED)].flatMap(([, list = '']) => list.match(/[^`, ][^`]*:\d+/g) ?? []));
  return [...cited].flatMap((citation) => {
    const colon = citation.lastIndexOf(':');
    const line = Number(citation.slice(colon + 1));
    const lines = lineCount(env, repo, commit, citation.slice(0, colon));
    if (lines === undefined) return [`${citation} (no such file, or it is empty)`];
    return line >= 1 && line <= lines ? [] : [`${citation} (the file has ${lines} lines)`];
  });
}

/** The UI states that no acceptance criterion of `refined-acs.md` names. Risks and out of scope do not count. */
export function missingUiStates(refinedAcs: string): string[] {
  const criteria = /^## Acceptance criteria$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(refinedAcs)?.[1] ?? '';
  return UI_STATES.filter((state) => !new RegExp(`\\b${state}s?\\b`, 'i').test(criteria));
}
