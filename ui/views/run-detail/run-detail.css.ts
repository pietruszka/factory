import { style } from '@vanilla-extract/css';

import { vars } from '../../theme.css';

export const page = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '20px',
});

export const title = style({
  margin: 0,
  fontSize: '22px',
  fontWeight: 600,
});

export const meta = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '8px 16px',
  margin: 0,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const summary = style({
  margin: 0,
  color: vars.color.text2,
});

export const tiles = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
  gap: '12px',
});

export const tile = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '4px',
  padding: '12px 14px',
  background: vars.color.panel,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
});

export const tileLabel = style({
  margin: 0,
  color: vars.color.muted,
  fontSize: '12px',
});

export const figure = style({
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: '18px',
});

export const sub = style({
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '12px',
});

export const badge = style({
  display: 'inline-flex',
  margin: 0,
  padding: '2px 8px',
  borderRadius: vars.radius.badge,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
  selectors: {
    '&[data-variant="live"]': { color: vars.color.accentText, background: vars.color.accentSoft },
    '&[data-variant="human"]': { color: vars.color.violetText, background: vars.color.violetSoft },
    '&[data-variant="ok"]': { color: vars.color.ok, background: vars.color.okSoft },
    '&[data-variant="attention"]': { color: vars.color.err, background: vars.color.errSoft },
    '&[data-variant="solid"]': { color: vars.color.bg, background: vars.color.err },
    '&[data-variant="amber"]': { color: vars.color.warn, background: vars.color.warnSoft },
    '&[data-variant="neutral"]': { color: vars.color.muted, background: vars.color.panel2 },
  },
});

export const heading = style({
  margin: '0 0 8px',
  fontSize: '16px',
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
  fontFamily: vars.font.mono,
  verticalAlign: 'top',
});

export const head = style({
  color: vars.color.muted,
  fontFamily: vars.font.text,
  fontSize: '12px',
  fontWeight: 500,
});

export const chooser = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '8px',
  margin: 0,
  padding: 0,
  listStyle: 'none',
});

export const chooserLink = style({
  display: 'block',
  padding: '12px 14px',
  color: 'inherit',
  textDecoration: 'none',
  background: vars.color.panel,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
  fontFamily: vars.font.mono,
});
