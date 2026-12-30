import { EditorLink } from '../../components/editor-link';

/**
 * A source file such as `src/todo.ts`, with a folder and an extension. Not a part of an address.
 * shortcut: a text such as `Node.js/React.js` matches too, check against the files of the worktree once the run lists them.
 */
const SOURCE_FILE = /(?<![\w/.:?&=-])((?:[\w.@-]+\/)+[\w.@-]*\.[A-Za-z]\w*)/;

/** Text whose source files open from the worktree of the run. */
export function SourceText({ text }: { text: string }) {
  // A split on one group puts the files at the odd places.
  return text.split(SOURCE_FILE).map((part, index) => (index % 2 === 0 ? part : <EditorLink key={index} root="worktree" path={part}>{part}</EditorLink>));
}
