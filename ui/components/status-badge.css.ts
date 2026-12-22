import { style, styleVariants } from '@vanilla-extract/css';

import { vars } from '../theme.css';

const mix = 'color-mix(in srgb, currentColor 40%, transparent)';

export const badge = style({
  display: 'inline-flex',
  alignItems: 'center',
  margin: 0,
  borderRadius: vars.radius.badge,
  fontFamily: vars.font.mono,
  selectors: {
    '&[data-variant="live"]': { color: vars.color.accentText, background: vars.color.accentSoft },
    '&[data-variant="human"]': { color: vars.color.violetText, background: vars.color.violetSoft },
    '&[data-variant="ok"]': { color: vars.color.ok, background: vars.color.okSoft },
    '&[data-variant="attention"]': { color: vars.color.err, background: vars.color.errSoft },
    '&[data-variant="solid"]': { color: vars.color.bg, background: vars.color.err },
    '&[data-variant="amber"]': { color: vars.color.warn, background: vars.color.warnSoft },
    '&[data-variant="neutral"]': { color: vars.color.muted, background: vars.color.panel2 },
    '&[data-state="pass"]': { color: vars.color.ok, background: vars.color.okSoft },
    '&[data-state="failed"]': { color: vars.color.err, background: vars.color.errSoft },
    '&[data-state="inspected_nothing"]': { color: vars.color.warn, background: vars.color.warnSoft },
  },
});

export const size = styleVariants({
  list: {
    gap: vars.space.xs,
    padding: '2px 8px',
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
    height: '24px',
    padding: '0 10px',
    fontSize: vars.fontSize.sm,
    lineHeight: '24px',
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

export const border = styleVariants({
  none: {},
  list: {
    borderStyle: 'solid',
    borderWidth: '1px',
    selectors: {
      '&[data-variant="live"]': { borderColor: vars.color.accentBorder },
      '&[data-variant="human"]': { borderColor: vars.color.violetBorder },
      '&[data-variant="ok"]': { borderColor: vars.color.ok },
      '&[data-variant="attention"]': { borderColor: vars.color.err },
      '&[data-variant="solid"]': { borderColor: vars.color.err },
      '&[data-variant="amber"]': { borderColor: vars.color.warn },
      '&[data-variant="neutral"]': { borderColor: vars.color.borderStrong },
    },
  },
  step: {
    border: '1px solid transparent',
    selectors: {
      '&[data-variant="live"]': { borderColor: vars.color.accentBorder },
      '&[data-variant="human"]': { borderColor: vars.color.violetBorder },
      '&[data-variant="ok"]': { borderColor: mix },
      '&[data-variant="attention"]': { borderColor: mix },
      '&[data-variant="solid"]': { borderColor: vars.color.err },
      '&[data-variant="amber"]': { borderColor: mix },
      '&[data-variant="neutral"]': { borderColor: vars.color.borderStrong },
    },
  },
  gate: {
    border: '1px solid transparent',
    selectors: {
      '&[data-state="pass"]': { borderColor: mix },
      '&[data-state="failed"]': { borderColor: mix },
      '&[data-state="inspected_nothing"]': { borderColor: mix },
    },
  },
});
