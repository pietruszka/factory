import { style } from '@vanilla-extract/css';

import { vars } from '../theme.css';

export const segmented = style({
  display: 'flex',
  flexShrink: 0,
  alignItems: 'center',
  height: '26px',
  padding: '2px',
  borderRadius: vars.radius.chip,
  background: vars.color.panel,
});

export const segmentedButton = style({
  margin: 0,
  padding: '0 12px',
  height: '22px',
  border: 'none',
  borderRadius: vars.radius.sm,
  background: 'transparent',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  cursor: 'pointer',
  selectors: {
    '&[aria-pressed="true"]': {
      background: vars.color.panel2,
      color: vars.color.text,
    },
  },
});
