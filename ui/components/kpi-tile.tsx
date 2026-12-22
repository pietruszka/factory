import type { ReactNode } from 'react';

import { figure, label, listSub, listTile, runSub, runTile } from './kpi-tile.css';

export function KpiTile({
  variant,
  label: title,
  value,
  labelTestId,
  valueTestId,
  ariaLabel,
  testId,
  children,
}: {
  variant: 'list' | 'run';
  label: ReactNode;
  value: ReactNode;
  labelTestId?: string;
  valueTestId?: string;
  ariaLabel?: string;
  testId?: string;
  children?: ReactNode;
}) {
  const list = variant === 'list';
  const Label = list ? 'h2' : 'p';
  return (
    <section className={list ? listTile : runTile} aria-label={ariaLabel} data-testid={testId}>
      <Label className={label} data-testid={labelTestId}>{title}</Label>
      <p className={figure} data-testid={valueTestId}>{value}</p>
      {children}
    </section>
  );
}

export function KpiSub({
  variant,
  testId,
  children,
}: {
  variant: 'list' | 'run';
  testId?: string;
  children: ReactNode;
}) {
  return <p className={variant === 'list' ? listSub : runSub} data-testid={testId}>{children}</p>;
}
