import { style, styleVariants } from '@vanilla-extract/css';

import { vars } from '../theme.css';

export const microLabel = style({
  color: vars.color.muted,
  fontSize: vars.fontSize.micro,
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
});

export const heading = style({
  margin: 0,
  fontSize: vars.fontSize.section,
  fontWeight: 600,
});

const row = {
  display: 'flex',
  alignItems: 'baseline',
  gap: vars.space.md,
} as const;

export const head = styleVariants({
  run: row,
  gate: {
    ...row,
    flexWrap: 'wrap',
    gap: '14px',
  },
  step: {
    ...row,
    justifyContent: 'space-between',
  },
  pending: {
    ...row,
    flexWrap: 'wrap',
    padding: '16px 18px 4px',
  },
  review: {
    ...row,
    flexWrap: 'wrap',
    padding: '16px 18px 0',
  },
});
