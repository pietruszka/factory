import { style } from '@vanilla-extract/css';

import { vars } from '../theme.css';

export const copyButton = style({
  flexShrink: 0,
  height: '26px',
  minWidth: '68px',
  padding: '0 12px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.borderStrong}`,
  background: vars.color.panel,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  fontWeight: 500,
  cursor: 'pointer',
});
