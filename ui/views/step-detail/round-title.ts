import type { ExplorerBody } from '../../hooks/use-explorer';

type Action = ExplorerBody['actions'][number];

const REF = / (f\d+)?e\d+$/;

/** The action with the element it used in place of the ref, when the explorer saved it. */
export const nameOf = ({ action, target }: Action): string => (target === undefined ? action : action.replace(REF, () => ` ${target}`));

/**
 * What a round is about: the title that the model gave it, or else its actions, such as `Click Delete milk`. Null when
 * an action is known by its ref only, which says nothing to a person.
 */
export function roundTitle(actions: readonly Action[]): string | null {
  const first = actions[0];
  if (first === undefined) return null;
  if (first.title !== undefined) return first.title;
  if (first.round === 0) return 'Open the app';
  if (actions.some((action) => action.target === undefined && REF.test(action.action))) return null;
  const said = actions.map((action) => nameOf(action.target === undefined ? action : { ...action, target: action.target.replace(/^[a-z]+ "(.*)"$/, '$1') })).join(', ');
  return said.charAt(0).toUpperCase() + said.slice(1);
}
