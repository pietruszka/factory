import { createContext, useContext, type ReactNode } from 'react';

import type { DetailRun } from '../hooks/use-run-detail';
import type { ServerInfo } from '../hooks/use-server';
import { editorUri } from '../format';
import { editorLink } from './editor-link.css';
import { TextButton } from './text-button';

interface EditorFiles {
  /** Undefined until `GET /api/server` answers. No link is drawn before that. */
  editor: ServerInfo['editor'] | undefined;
  run: Pick<DetailRun, 'run_id' | 'run_folder' | 'worktree'>;
}

const EditorContext = createContext<EditorFiles | null>(null);

/** A route screen puts the loaded run and editor here for the `EditorLink`s below it. */
export function EditorProvider({ editor, run, children }: EditorFiles & { children: ReactNode }) {
  return <EditorContext value={{ editor, run }}>{children}</EditorContext>;
}

/**
 * Opens a file of the run in the editor on this computer. Its children stay plain text when the file cannot be opened.
 * `run` paths are run-folder artifacts, with or without `runs/<runId>/` in front. `worktree` paths are source files.
 */
export function EditorLink({ root, path, line, children }: {
  root: 'run' | 'worktree';
  path: string;
  line?: number | null;
  children: ReactNode;
}) {
  const files = useContext(EditorContext);
  if (files === null || files.editor === undefined) return <>{children}</>;
  const { editor, run } = files;
  let href: string | null;
  if (root === 'worktree') {
    const { worktree } = run;
    if (worktree === null || worktree.removed || !worktree.exists) {
      return <span title="The worktree of this run is unavailable, so this file cannot be opened">{children}</span>;
    }
    href = editorUri(editor, worktree.path, path, line);
  } else {
    const prefix = `runs/${run.run_id}/`;
    const file = path.startsWith(prefix) ? path.slice(prefix.length) : path;
    href = run.run_folder?.files.includes(file) === true ? editorUri(editor, run.run_folder.path, file, line) : null;
  }
  if (href === null) return <>{children}</>;
  return <TextButton className={editorLink} href={href} title={`Open in ${editor === 'cursor' ? 'Cursor' : 'VS Code'}`}>{children}</TextButton>;
}
