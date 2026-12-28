import type { ReactNode } from 'react';

import { emptyMark, emptyPanel, emptyTitle, emptyWhy, errorLine, loadingLine } from './empty-state.css';

export function QueryState({
  testId,
  error,
  children,
}: {
  testId?: string;
  error?: boolean;
  children: ReactNode;
}) {
  return <p className={error === true ? errorLine : loadingLine} data-testid={testId}>{children}</p>;
}

/** Render while a screen has no data to show: `error` when the request failed with nothing loaded, otherwise Loading. */
export function QueryGate({ query, error, testId }: {
  query: { isError: boolean; data: unknown };
  error: string;
  testId: string;
}) {
  // A failed later poll keeps `data`, so it is not an error here.
  if (query.isError && query.data === undefined) return <QueryState error testId={testId}>{error}</QueryState>;
  return <QueryState>Loading</QueryState>;
}

/** Says why a block has nothing to show. `children` is an optional action under the reason. */
export function EmptyPanel({ title, why, as = 'p', testId, titleTestId, whyTestId, className, children }: {
  title: string;
  why: string;
  as?: 'h2' | 'p';
  testId?: string;
  titleTestId?: string;
  whyTestId?: string;
  className?: string;
  children?: ReactNode;
}) {
  const Title = as;
  return (
    <div className={className === undefined ? emptyPanel : `${emptyPanel} ${className}`} data-testid={testId}>
      <span className={emptyMark} aria-hidden="true">∅</span>
      <Title className={emptyTitle} data-testid={titleTestId}>{title}</Title>
      <p className={emptyWhy} data-testid={whyTestId}>{why}</p>
      {children}
    </div>
  );
}
