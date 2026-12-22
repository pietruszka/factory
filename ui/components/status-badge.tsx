import type { ReactNode } from 'react';

import { badge, border, dot, dotTight, size } from './status-badge.css';

type BadgeSize = keyof typeof size;
type BadgeBorder = keyof typeof border;

export function StatusBadge({
  tone,
  children,
  as = 'span',
  size: badgeSize,
  border: badgeBorder,
  dot: showDot,
  stateAttr = 'variant',
  testId,
}: {
  tone: string;
  children: ReactNode;
  as?: 'span' | 'p';
  size: BadgeSize;
  border: BadgeBorder;
  dot: boolean;
  stateAttr?: 'variant' | 'state';
  testId?: string;
}) {
  const Tag = as;
  const mark = showDot ? (badgeSize === 'list' ? dot : dotTight) : '';
  const className = `${badge} ${size[badgeSize]} ${border[badgeBorder]}${mark === '' ? '' : ` ${mark}`}`;
  const state = stateAttr === 'state' ? { 'data-state': tone } : { 'data-variant': tone };
  return <Tag className={className} {...(testId === undefined ? {} : { 'data-testid': testId })} {...state}>{children}</Tag>;
}
