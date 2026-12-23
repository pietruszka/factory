import { styleVariants } from '@vanilla-extract/css';

import { vars } from '../theme.css';

const listBase = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.space.xs,
  height: '30px',
  padding: '0 10px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.panel,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  cursor: 'pointer',
} as const;

const logBase = {
  height: '30px',
  padding: '0 10px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.panel,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
} as const;

const conversationBase = {
  display: 'inline-flex',
  alignItems: 'center',
  height: '30px',
  margin: 0,
  padding: '0 10px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.panel,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  cursor: 'pointer',
} as const;

export const chip = styleVariants({
  list: listBase,
  log: {
    ...logBase,
    selectors: {
      '&[aria-pressed="true"]': {
        borderColor: vars.color.accentBorder,
        background: vars.color.accentSoft,
        color: vars.color.accentText,
      },
    },
  },
  conversation: conversationBase,
});

export const chipOn = styleVariants({
  list: {
    ...listBase,
    background: vars.color.accentSoft,
    borderColor: vars.color.accentBorder,
    color: vars.color.accentText,
  },
  conversation: {
    ...conversationBase,
    background: vars.color.accentSoft,
    borderColor: vars.color.accentBorder,
    color: vars.color.accentText,
  },
});
