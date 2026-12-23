import { style } from '@vanilla-extract/css';

import { vars } from '../theme.css';

export const emptyMark = style({
  display: 'grid',
  placeItems: 'center',
  width: '48px',
  height: '48px',
  borderRadius: vars.radius.table,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.panel,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '20px',
});

export const emptyPanel = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: vars.space.sm,
  padding: '28px 24px',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
  background: vars.color.panel,
  textAlign: 'center',
});

export const emptyTitle = style({
  margin: 0,
  color: vars.color.text,
  fontSize: vars.fontSize.section,
  fontWeight: 600,
});

export const emptyWhy = style({
  margin: 0,
  color: vars.color.text2,
  fontSize: vars.fontSize.body,
  lineHeight: '22px',
});

export const errorLine = style({
  margin: 0,
  color: vars.color.err,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  lineHeight: '16px',
  whiteSpace: 'pre-wrap',
});

export const loadingLine = style({
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});
