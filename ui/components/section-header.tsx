import type { ReactNode } from 'react';

import { head, heading } from './section-header.css';

export function SectionHeader({
  title,
  as = 'h2',
  titleTestId,
  variant = 'run',
  children,
}: {
  title?: ReactNode;
  as?: 'h2' | 'p' | 'span';
  titleTestId?: string;
  variant?: keyof typeof head;
  children?: ReactNode;
}) {
  const Title = as;
  return (
    <div className={head[variant]}>
      {title === undefined ? null : <Title className={heading} data-testid={titleTestId}>{title}</Title>}
      {children}
    </div>
  );
}
