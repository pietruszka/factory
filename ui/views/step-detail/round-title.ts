import type { ExplorerBody } from '../../hooks/use-explorer';

type Action = ExplorerBody['actions'][number];

const REF = / (f\d+)?e\d+$/;

/** The action with the element it used in place of the ref, when the explorer saved it. */
export const nameOf = ({ action, target }: Action): string => (target === undefined ? action : action.replace(REF, () => ` ${target}`));

/**
 * What a round is about: the title that the model gave it, or else its actions, such as `Click Delete milk`. An action
 * known by its ref only says nothing to a person, so it is left out. Null when no other is left.
 */
export function roundTitle(actions: readonly Action[]): string | null {
  const first = actions[0];
  if (first === undefined) return null;
  if (first.title !== undefined) return first.title;
  if (first.round === 0) return 'Open the app';
  const said = actions.flatMap((action) => {
    if (action.target === undefined) return REF.test(action.action) ? [] : [action.action];
    return [nameOf({ ...action, target: action.target.replace(/^[a-z]+ "(.*)"$/, '$1') })];
  }).join(', ');
  return said === '' ? null : said.charAt(0).toUpperCase() + said.slice(1);
}
