import { globalStyle, style } from '@vanilla-extract/css';

import { vars } from '../../theme.css';
import { identity } from './run-detail.css';

export const badge = style({
  position: 'relative',
  display: 'inline-flex',
});

export const badgeButton = style([identity, {
  color: vars.color.text,
  font: 'inherit',
  cursor: 'pointer',
  selectors: {
    '&[aria-expanded="true"]': { borderColor: vars.color.accent, background: vars.color.accentSoft },
  },
}]);

export const popover = style({
  position: 'absolute',
  top: 'calc(100% + 10px)',
  left: 0,
  zIndex: 10,
  width: '868px',
  maxWidth: 'calc(100vw - 64px)',
  padding: '14px 18px',
  borderRadius: vars.radius.table,
  border: `1px solid ${vars.color.accentBorder}`,
  background: `color-mix(in srgb, ${vars.color.accent} 3%, ${vars.color.codeBg})`,
  boxShadow: '0 8px 40px rgb(0 0 0 / 40%)',
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  // The point at the badge.
  '::before': {
    content: '""',
    position: 'absolute',
    top: '-6px',
    left: '47px',
    width: '10px',
    height: '10px',
    borderTop: `1px solid ${vars.color.accentBorder}`,
    borderLeft: `1px solid ${vars.color.accentBorder}`,
    background: 'inherit',
    transform: 'rotate(45deg)',
  },
});

const row = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.space.md,
} as const;

export const popoverHead = style(row);

export const popoverTitle = style({
  color: vars.color.accentText,
  fontWeight: 700,
  textTransform: 'uppercase',
});

export const strip = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '8px 14px',
  margin: '18px 0',
  padding: 0,
  listStyle: 'none',
});

export const chip = style({
  position: 'relative',
  display: 'inline-flex',
  alignItems: 'center',
  height: '28px',
  padding: '0 7px',
  borderRadius: vars.radius.sm,
  border: `1px solid ${vars.color.border}`,
  color: vars.color.muted,
  fontSize: '10px',
  whiteSpace: 'nowrap',
  selectors: {
    '&:not(:last-child)::after': { content: '"→"', position: 'absolute', left: 'calc(100% + 3px)', fontSize: vars.fontSize.body, fontWeight: 400 },
    '&[data-state="done"]': { borderColor: `color-mix(in srgb, ${vars.color.ok} 40%, transparent)`, background: vars.color.okSoft, color: vars.color.ok },
    '&[data-state="running"]': { borderColor: vars.color.accent, background: vars.color.accentSoft, color: vars.color.accentText, fontWeight: 700 },
    '&[data-state="waiting"]': { borderColor: vars.color.violetBorder, background: vars.color.violetSoft, color: vars.color.violetText, fontWeight: 700 },
    '&[data-state="stopped"]': { borderColor: vars.color.warn, background: vars.color.warnSoft, color: vars.color.warn, fontWeight: 700 },
  },
});

export const popoverFoot = style([row, {
  paddingTop: vars.space.md,
  borderTop: `1px solid ${vars.color.border}`,
  color: vars.color.muted,
  fontFamily: vars.font.text,
  fontSize: vars.fontSize.sm,
}]);

export const popoverLink = style({
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontWeight: 700,
  textDecoration: 'none',
});

/** The paragraphs of the box have no margin of their own. */
globalStyle(`${popover} p`, { margin: 0 });
