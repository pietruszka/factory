import { style } from '@vanilla-extract/css';

import { vars } from '../theme.css';

export const sheetButton = style({
  height: '32px',
  padding: '0 16px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.borderStrong}`,
  background: vars.color.panel2,
  color: vars.color.text,
  fontFamily: vars.font.text,
  fontSize: '13px',
  fontWeight: 600,
  cursor: 'pointer',
});

export const sheet = style({
  boxSizing: 'border-box',
  position: 'fixed',
  inset: '0 0 0 auto',
  width: '540px',
  maxWidth: '100vw',
  height: '100dvh',
  maxHeight: 'none',
  margin: 0,
  padding: '0 24px 24px',
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  border: 0,
  borderLeft: `1px solid ${vars.color.borderStrong}`,
  background: `linear-gradient(${vars.color.panel}, ${vars.color.panel}) ${vars.color.bg}`,
  color: vars.color.text,
  fontFamily: vars.font.text,
  '::backdrop': { background: 'rgb(0 0 0 / 60%)' },
});

export const sheetHead = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.space.md,
  margin: '0 -24px',
  padding: '20px 24px',
  borderBottom: `1px solid ${vars.color.border}`,
});

export const sheetTitle = style({ margin: 0, fontSize: '18px', fontWeight: 600 });

export const sheetSub = style({ margin: '4px 0 0', color: vars.color.muted, fontFamily: vars.font.mono, fontSize: vars.fontSize.mono });
