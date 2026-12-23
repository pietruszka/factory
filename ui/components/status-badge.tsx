import type { ReactNode } from 'react';

import { badge, dot, dotTight, size } from './status-badge.css';

type BadgeSize = keyof typeof size;

export function StatusBadge({
  tone,
  children,
  as = 'span',
  size: badgeSize,
  dot: showDot,
  stateAttr = 'variant',
  testId,
}: {
  tone: string;
  children: ReactNode;
  as?: 'span' | 'p';
  size: BadgeSize;
  dot: boolean;
  stateAttr?: 'variant' | 'state';
  testId?: string;
}) {
  const Tag = as;
  const mark = showDot ? (badgeSize === 'list' ? dot : dotTight) : '';
  const className = `${badge} ${size[badgeSize]}${mark === '' ? '' : ` ${mark}`}`;
  const state = stateAttr === 'state' ? { 'data-state': tone } : { 'data-variant': tone };
  return <Tag className={className} {...(testId === undefined ? {} : { 'data-testid': testId })} {...state}>{children}</Tag>;
}
