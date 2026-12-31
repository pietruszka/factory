import { prLink } from './run-detail.css';

/** A pull request number that opens it, or plain text when its address was not recorded. */
export function PrLink({ pr, testId, children }: { pr: { url?: string | undefined }; testId: string; children: string }) {
  return pr.url === undefined
    ? <span data-testid={testId}>{children}</span>
    : <a className={prLink} data-testid={testId} href={pr.url}>{children}</a>;
}
