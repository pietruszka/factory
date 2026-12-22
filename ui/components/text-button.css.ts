import { style } from '@vanilla-extract/css';

import { vars } from '../theme.css';

export const textButton = style({
  margin: 0,
  padding: 0,
  border: 'none',
  background: 'none',
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  cursor: 'pointer',
});
