import { style } from '@vanilla-extract/css';

import { vars } from '../../theme.css';

export const stack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '26px',
  marginTop: '26px',
});

export const pair = style({
  display: 'grid',
  gridTemplateColumns: '664fr 688fr',
  gap: '24px',
  alignItems: 'start',
});

export const section = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '13px',
  minWidth: 0,
});

export const note = style({
  margin: 0,
  color: vars.color.muted,
  fontSize: vars.fontSize.sm,
});

export const gateCol = style({ width: '9%' });
export const commandCol = style({ width: '23%' });
export const exitCol = style({ width: '5%' });
export const checkCol = style({ width: '18%' });
export const durationCol = style({ width: '7%' });
export const evidenceCol = style({ width: '24%' });
export const resultCol = style({ width: '14%' });

export const verifierCol = style({ width: '23%' });
export const rowsCol = style({ width: '9%' });
export const lookedCol = style({ width: '39%' });
export const verifierResultCol = style({ width: '29%' });

export const acCol = style({ width: '10%' });
export const criterionCol = style({ width: '35%' });
export const testCol = style({ width: '41%' });
export const mapResultCol = style({ width: '14%' });

export const command = style({
  color: vars.color.text2,
});

export const prompt = style({
  color: vars.color.muted,
});

export const evidence = style({
  color: vars.color.accentText,
});

export const lines = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.xxs,
});

export const miss = style({
  color: vars.color.accentText,
});

export const quiet = style({
  color: vars.color.muted,
});

export const criterion = style({
  fontFamily: vars.font.text,
  fontSize: '13px',
});

export const mapResult = style({
  fontSize: vars.fontSize.sm,
  selectors: {
    '&[data-tone="ok"]': { color: vars.color.ok },
    '&[data-tone="err"]': { color: vars.color.err },
    '&[data-tone="warn"]': { color: vars.color.warn },
  },
});

export const foot = style({
  boxShadow: 'none',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});
