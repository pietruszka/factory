import type { ReactNode } from 'react';

import { figure, label, listSub, listTile, runSub, runTile, usageFigure, usageTile } from './kpi-tile.css';

export function KpiTile({
  variant,
  label: title,
  value,
  labelTestId,
  valueTestId,
  ariaLabel,
  testId,
  tone,
  children,
}: {
  variant: 'list' | 'run' | 'usage';
  label: ReactNode;
  value: ReactNode;
  labelTestId?: string;
  valueTestId?: string;
  ariaLabel?: string;
  testId?: string;
  /** Colours a `usage` tile. */
  tone?: 'amber';
  children?: ReactNode;
}) {
  const list = variant === 'list';
  const Label = list ? 'h2' : 'p';
  return (
    <section className={{ list: listTile, run: runTile, usage: usageTile }[variant]} data-variant={tone} aria-label={ariaLabel} data-testid={testId}>
      <Label className={label} data-testid={labelTestId}>{title}</Label>
      <p className={variant === 'usage' ? usageFigure : figure} data-testid={valueTestId}>{value}</p>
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
