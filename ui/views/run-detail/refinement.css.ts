import { globalStyle, style } from '@vanilla-extract/css';

import { vars } from '../../theme.css';

export const stack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.lg,
  marginTop: vars.space.xl,
});

export const columns = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: vars.space.lg,
  alignItems: 'start',
});

export const pauseGrid = style({
  display: 'grid',
  gridTemplateColumns: '76px 1fr',
  gap: vars.space.sm,
  alignItems: 'center',
});

export const chip = style({
  display: 'inline-block',
  marginRight: vars.space.md,
  padding: '4px 10px',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const muted = style({
  margin: '4px 0 0',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  overflowWrap: 'anywhere',
});

export const accent = style({
  margin: '4px 0 0',
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  overflowWrap: 'anywhere',
});

export const list = style({
  listStyle: 'none',
  margin: '12px 0 0',
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.md,
});

export const row = style({
  display: 'grid',
  gridTemplateColumns: '40px 1fr',
  gap: vars.space.sm,
});

export const title = style({
  margin: 0,
  fontSize: vars.fontSize.body,
  fontWeight: 600,
});

export const previews = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.space.xxl,
  marginTop: vars.space.md,
});

export const preview = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.sm,
  width: '253px',
  color: vars.color.text,
  textDecoration: 'none',
});

globalStyle(`${preview} img`, {
  width: '100%',
  height: '158px',
  objectFit: 'cover',
  objectPosition: 'top',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.border}`,
});
