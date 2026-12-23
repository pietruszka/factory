import type { ReactNode } from 'react';

import { errorLine, loadingLine } from './empty-state.css';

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
