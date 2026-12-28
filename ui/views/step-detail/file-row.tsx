import { EditorLink } from '../../components/editor-link';
import { fileKind, filePill, outputsFile } from './step-detail.css';

/** One file and a fact about it: its change kind or its hash. */
export function FileRow({ path, detail, testId, detailTestId }: { path: string; detail: string; testId: string; detailTestId: string }) {
  return (
    <div className={filePill}>
      <span className={outputsFile} data-testid={testId}>{detail === 'deleted' ? path : <EditorLink root="worktree" path={path}>{path}</EditorLink>}</span>
      <span className={fileKind} data-testid={detailTestId}>{detail}</span>
    </div>
  );
}
