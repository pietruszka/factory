import { style } from '@vanilla-extract/css';

import { vars } from '../theme.css';

export const tabs = style({
  display: 'flex',
  alignItems: 'center',
  gap: '22px',
  position: 'relative',
  borderBottom: `1px solid ${vars.color.border}`,
});

export const tabButton = style({
  margin: 0,
  padding: 0,
  border: 'none',
  background: 'none',
  font: 'inherit',
  cursor: 'pointer',
  textDecoration: 'none',
});

const label = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.space.sm,
  height: '40px',
  fontSize: vars.fontSize.body,
} as const;

export const tab = style({
  ...label,
  color: vars.color.muted,
});

export const tabOn = style({
  ...label,
  color: vars.color.text,
});

export const tabMark = style({
  position: 'absolute',
  left: 0,
  bottom: 0,
  height: '2px',
  background: vars.color.accent,
  pointerEvents: 'none',
  '@media': {
    '(prefers-reduced-motion: no-preference)': {
      transition: 'transform 220ms ease-out, width 220ms ease-out',
    },
  },
});
