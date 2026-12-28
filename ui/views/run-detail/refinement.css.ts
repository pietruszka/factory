import { globalStyle, style } from '@vanilla-extract/css';

import { vars } from '../../theme.css';

export const stack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.lg,
  marginTop: '24px',
});

globalStyle(`${stack} > :first-child`, { marginBottom: vars.space.sm });

export const columns = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  gap: vars.space.lg,
  alignItems: 'start',
});

export const pauseGrid = style({
  display: 'grid',
  gridTemplateColumns: '68px 1fr',
  gap: vars.space.sm,
  alignItems: 'center',
});

export const chip = style({
  display: 'inline-block',
  marginRight: vars.space.md,
  padding: '5px 9px',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  background: vars.color.codeBg,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const muted = style({
  margin: '8px 0 0',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  overflowWrap: 'anywhere',
});

export const accent = style({
  margin: '8px 0 0',
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  overflowWrap: 'anywhere',
});

export const list = style({
  listStyle: 'none',
  margin: '18px 0 0',
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: '19px',
});

export const row = style({
  display: 'grid',
  gridTemplateColumns: '48px 1fr',
  alignItems: 'baseline',
  gap: vars.space.sm,
});

/** Where a decision comes from, with who made it beside it. */
export const sourceLine = style({
  display: 'grid',
  gridTemplateColumns: '70% 1fr',
});

export const ruledList = style([list, { gap: 0 }]);

export const questionRow = style({
  display: 'grid',
  gridTemplateColumns: '20px 1fr',
  gap: vars.space.sm,
  padding: '14px 0 13px',
  selectors: {
    '&:first-child': { paddingTop: 0 },
    '&:last-child': { paddingBottom: vars.space.sm },
    '&:not(:last-child)': { borderBottom: `1px solid ${vars.color.border}` },
  },
});

export const questionNumber = style({
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.section,
});

export const fileName = style({
  margin: 0,
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  overflowWrap: 'anywhere',
});

export const files = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.md,
  maxWidth: '280px',
  paddingTop: '14px',
});

export const title = style({
  margin: 0,
  fontSize: vars.fontSize.body,
  fontWeight: 600,
});

export const previews = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: `${vars.space.xxl} 47px`,
  marginTop: vars.space.lg,
});

export const preview = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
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

globalStyle(`${preview} span`, { margin: 0 });
