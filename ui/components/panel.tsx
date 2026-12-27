import type { ReactNode } from 'react';

import { padding, radius, surface, tone } from './panel.css';

export function Panel({
  as = 'div',
  pad,
  radius: corner = 'card',
  tone: edge,
  className,
  children,
}: {
  as?: 'div' | 'section' | 'li';
  pad?: keyof typeof padding;
  radius?: keyof typeof radius;
  tone?: keyof typeof tone;
  className?: string;
  children: ReactNode;
}) {
  const Tag = as;
  const cls = [surface, radius[corner], pad === undefined ? '' : padding[pad], edge === undefined ? '' : tone[edge], className ?? '']
    .filter((part) => part !== '')
    .join(' ');
  return <Tag className={cls}>{children}</Tag>;
}
