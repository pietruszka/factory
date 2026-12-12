import { style } from '@vanilla-extract/css';

import { vars } from '../../theme.css';

export const stack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '18px',
});

export const heading = style({
  margin: 0,
  fontSize: '16px',
  fontWeight: 600,
});

export const table = style({
  width: '100%',
  borderCollapse: 'collapse',
  fontSize: '13px',
});

export const cell = style({
  padding: '8px 10px',
  borderBottom: `1px solid ${vars.color.border}`,
  textAlign: 'left',
  verticalAlign: 'top',
});

export const mono = style({
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const head = style({
  color: vars.color.muted,
  fontSize: '11px',
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
});

export const state = style({
  display: 'inline-flex',
  alignItems: 'center',
  height: '22px',
  padding: '0 8px',
  borderRadius: vars.radius.badge,
  fontFamily: vars.font.mono,
  fontSize: '12px',
  selectors: {
    '&[data-state="pass"]': { color: vars.color.ok, background: vars.color.okSoft },
    '&[data-state="failed"]': { color: vars.color.err, background: vars.color.errSoft },
    '&[data-state="inspected_nothing"]': { color: vars.color.warn, background: vars.color.warnSoft },
  },
});

export const mapList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
  margin: 0,
  padding: 0,
  listStyle: 'none',
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});
