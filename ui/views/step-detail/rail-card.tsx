import type { ReactNode } from 'react';

import { label } from '../../components/kpi-tile.css';
import { Panel } from '../../components/panel';
import { kv, kvKey, railCard } from './step-detail.css';

export function RailCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Panel as="section" pad="rail" className={railCard}>
      <p className={label}>{title}</p>
      {children}
    </Panel>
  );
}

export function KeyValueRow({ name, testId, children }: { name: string; testId?: string; children: ReactNode }) {
  return <p className={kv}><span className={kvKey}>{name}</span><span data-testid={testId}>{children}</span></p>;
}
