import type { ReactNode } from 'react';

export function QueryState({ testId, children }: { testId?: string; children: ReactNode }) {
  return <p data-testid={testId}>{children}</p>;
}
