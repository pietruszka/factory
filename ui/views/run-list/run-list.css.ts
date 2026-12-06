import { style, styleVariants } from '@vanilla-extract/css';

import { vars } from '../../theme.css';

export const title = style({
  margin: '0.2rem 0 0',
  fontSize: '34px',
  fontWeight: 600,
});

export const tiles = style({
  display: 'flex',
  gap: '1rem',
  alignItems: 'stretch',
  margin: '1.25rem 0',
});

export const tile = style({
  minWidth: '10rem',
  padding: '0.8rem 1rem',
  background: vars.color.panel,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
});

export const tileCount = style({
  fontFamily: vars.font.mono,
  fontSize: '1.6rem',
  margin: '0.3rem 0',
});

export const tileHeading = style({
  margin: 0,
  fontSize: '16px',
  fontWeight: 600,
});

export const filters = style({
  display: 'flex',
  gap: '1rem',
  alignItems: 'center',
  marginBottom: '1rem',
});

export const filterLabel = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '0.25rem',
  fontSize: '11px',
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  color: vars.color.muted,
});

export const field = style({
  borderRadius: vars.radius.chip,
  padding: '0.35rem 0.5rem',
  border: `1px solid ${vars.color.border}`,
  background: 'transparent',
  color: 'inherit',
  fontFamily: vars.font.mono,
});

export const cards = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '0.75rem',
});

export const card = style({
  display: 'grid',
  gridTemplateColumns: '3rem 1fr auto auto auto auto',
  gap: '0.75rem',
  alignItems: 'center',
  padding: '0.85rem 1rem',
  background: vars.color.panel,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
});

export const flow = style({
  width: '2.2rem',
  height: '2.2rem',
  margin: 0,
  display: 'grid',
  placeItems: 'center',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.borderStrong}`,
  fontFamily: vars.font.mono,
});

export const cardTitle = style({
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: '16px',
});

export const lanes = style({
  display: 'flex',
  gap: '0.6rem',
  padding: 0,
  margin: '0.4rem 0 0',
  listStyle: 'none',
  fontSize: '12px',
  fontFamily: vars.font.mono,
  color: vars.color.muted,
});

export const footer = style({
  marginTop: '1.25rem',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '12px',
});

export const status = style({
  borderRadius: vars.radius.badge,
  borderStyle: 'solid',
  borderWidth: '1px',
  padding: '0.15rem 0.55rem',
  fontSize: '12.5px',
  fontFamily: vars.font.mono,
});

export const statusVariant = styleVariants({
  live: { color: vars.color.accentText, background: vars.color.accentSoft, borderColor: vars.color.accentBorder },
  human: { color: vars.color.violetText, background: vars.color.violetSoft, borderColor: vars.color.violetBorder },
  ok: { color: vars.color.ok, background: vars.color.okSoft, borderColor: vars.color.ok },
  attention: { color: vars.color.err, background: vars.color.errSoft, borderColor: vars.color.err },
  solid: { color: vars.color.bg, background: vars.color.err, borderColor: vars.color.err },
  amber: { color: vars.color.warn, background: vars.color.warnSoft, borderColor: vars.color.warn },
  neutral: { color: vars.color.muted, background: vars.color.panel2, borderColor: vars.color.borderStrong },
});
