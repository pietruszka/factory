import { style, styleVariants } from '@vanilla-extract/css';

import { vars } from '../theme.css';

const mix = 'color-mix(in srgb, currentColor 40%, transparent)';

export const badge = style({
  display: 'inline-flex',
  alignItems: 'center',
  margin: 0,
  border: '1px solid transparent',
  borderRadius: vars.radius.badge,
  fontFamily: vars.font.mono,
  selectors: {
    '&[data-variant="live"]': { color: vars.color.accentText, background: vars.color.accentSoft, borderColor: vars.color.accentBorder },
    '&[data-variant="human"]': { color: vars.color.violetText, background: vars.color.violetSoft, borderColor: vars.color.violetBorder },
    '&[data-variant="ok"]': { color: vars.color.ok, background: vars.color.okSoft, borderColor: mix },
    '&[data-variant="attention"]': { color: vars.color.err, background: vars.color.errSoft, borderColor: mix },
    '&[data-variant="solid"]': { color: vars.color.bg, background: vars.color.err, borderColor: vars.color.err },
    '&[data-variant="amber"]': { color: vars.color.warn, background: vars.color.warnSoft, borderColor: mix },
    '&[data-variant="neutral"]': { color: vars.color.muted, background: vars.color.panel2, borderColor: vars.color.borderStrong },
    '&[data-state="pass"]': { color: vars.color.ok, background: vars.color.okSoft, borderColor: mix },
    '&[data-state="failed"]': { color: vars.color.err, background: vars.color.errSoft, borderColor: mix },
    '&[data-state="inspected_nothing"]': { color: vars.color.warn, background: vars.color.warnSoft, borderColor: mix },
  },
});

export const size = styleVariants({
  list: {
    gap: vars.space.xs,
    height: '24px',
    padding: '0 8px',
    fontSize: vars.fontSize.mono,
  },
  detail: {
    gap: vars.space.xs,
    height: '24px',
    padding: '0 8px',
    fontSize: vars.fontSize.mono,
  },
  log: {
    gap: vars.space.xs,
    height: '22px',
    padding: '0 8px',
    fontSize: vars.fontSize.sm,
  },
  step: {
    gap: vars.space.xs,
    height: '24px',
    padding: '0 10px',
    fontSize: vars.fontSize.sm,
    lineHeight: '24px',
    whiteSpace: 'nowrap',
  },
  mini: {
    height: '18px',
    padding: '0 10px',
    fontSize: '10px',
    whiteSpace: 'nowrap',
  },
  gate: {
    boxSizing: 'border-box',
    verticalAlign: 'middle',
    gap: vars.space.xs,
    height: '21px', // a 22px pill makes the 42px row 43px tall
    padding: '0 8px',
    fontSize: vars.fontSize.sm,
    lineHeight: 1,
  },
});

export const dot = style({
  '::before': {
    content: '""',
    width: '6px',
    height: '6px',
    borderRadius: '50%',
    background: 'currentColor',
  },
});

export const dotTight = style({
  '::before': {
    content: '""',
    width: '6px',
    height: '6px',
    borderRadius: '50%',
    background: 'currentColor',
    flexShrink: 0,
  },
});
