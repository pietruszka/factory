import { style } from '@vanilla-extract/css';

import { vars } from '../../theme.css';

export const page = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '12px',
});

export const label = style({
  margin: '8px 0 0',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '11px',
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
});

export const block = style({
  margin: 0,
  color: vars.color.text,
  fontFamily: vars.font.text,
  fontSize: '14px',
});

export const code = style({
  margin: 0,
  padding: '12px',
  whiteSpace: 'pre-wrap',
  color: vars.color.text,
  background: vars.color.panel2,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
  lineHeight: '20px',
});
