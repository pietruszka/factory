import { draft, prLink } from './run-detail.css';

/** A pull request number that opens it, or plain text when its address was not recorded. Says `merged` once factory knows of the merge. */
export function PrLink({ pr, testId, children }: { pr: { url?: string | undefined; merged_at?: string | undefined }; testId: string; children: string }) {
  return (
    <span>
      {pr.url === undefined
        ? <span data-testid={testId}>{children}</span>
        : <a className={prLink} data-testid={testId} href={pr.url}>{children}</a>}
      {pr.merged_at === undefined ? null : <span className={draft} data-testid={`${testId}.merged`}> merged</span>}
    </span>
  );
}
