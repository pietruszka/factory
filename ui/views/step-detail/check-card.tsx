import type { ReactNode } from 'react';

import { Panel } from '../../components/panel';
import { StatusBadge } from '../../components/status-badge';
import { filterTags, grillTitle } from './step-detail.css';

/** A check that a flow C step passed. `children` is the history under it. */
export function CheckCard({ title, testId, className, children }: { title: string; testId: string; className: string; children: ReactNode }) {
  return (
    <Panel radius="table" pad="finding" className={className}>
      <p className={filterTags}>
        <StatusBadge tone="ok" size="log" dot={false}>passed</StatusBadge>
        <span className={grillTitle} data-testid={testId}>{title}</span>
      </p>
      {children}
    </Panel>
  );
}
