import { style } from '@vanilla-extract/css';

import { vars } from './theme.css';

export const page = style({
  minHeight: '100vh',
  colorScheme: vars.scheme,
  fontFamily: vars.font.text,
  color: vars.color.text,
  background: vars.color.bg,
  padding: '1.5rem 2rem 3rem',
});

export const top = style({
  display: 'flex',
  gap: '1rem',
  alignItems: 'center',
  justifyContent: 'space-between',
});

export const eyebrow = style({
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  fontSize: '11px',
  fontWeight: 500,
  color: vars.color.muted,
  margin: 0,
});

export const nav = style({
  display: 'flex',
  gap: '1rem',
  marginTop: '0.35rem',
});

export const navLink = style({
  color: vars.color.text,
  textDecoration: 'none',
});

export const themeButton = style({
  color: vars.color.accentInk,
  background: vars.color.accent,
  border: 'none',
  borderRadius: vars.radius.chip,
  padding: '0.35rem 0.7rem',
});
