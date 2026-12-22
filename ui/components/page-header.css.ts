import { style } from '@vanilla-extract/css';

import { vars } from '../theme.css';

export const crumb = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.space.sm,
  margin: 0,
  color: vars.color.muted,
  fontSize: '13px',
});

export const crumbLink = style({
  color: vars.color.accentText,
  textDecoration: 'none',
});

export const titleRow = style({
  display: 'flex',
  alignItems: 'baseline',
  flexWrap: 'wrap',
  gap: '14px',
});

export const title = style({
  margin: 0,
  fontSize: vars.fontSize.title,
  fontWeight: 600,
  letterSpacing: '-0.8px',
  lineHeight: 1.15,
});

export const summary = style({
  margin: 0,
  color: vars.color.text2,
  fontSize: vars.fontSize.summary,
  fontWeight: 500,
  lineHeight: 1.2,
});

export const meta = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '8px 14px',
  margin: 0,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const metaItem = style({
  display: 'inline-flex',
  alignItems: 'baseline',
  gap: vars.space.xs,
});

export const metaKey = style({
  color: vars.color.muted,
});
