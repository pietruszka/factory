import { style } from '@vanilla-extract/css';

import { cell } from '../../components/data-table.css';
import { vars } from '../../theme.css';

export const stack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '26px',
  marginTop: '26px',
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
export const resultCol = style({ width: '14%' });
export const commandCol = style({ width: '21%' });
export const checkCol = style({ width: '20%' });
export const durationCol = style({ width: '8%' });
export const evidenceCol = style({ width: '28%' });

/** The table cells do not wrap on their own. */
export const wraps = style({ whiteSpace: 'normal', overflowWrap: 'anywhere' });

export const roundHead = style([cell.gate, { color: vars.color.text2, fontFamily: vars.font.text, fontWeight: 600 }]);

export const verifierCol = style({ width: '17%' });
export const verifierResultCol = style({ width: '15%' });
export const rowsCol = style({ width: '7%' });
export const lookedCol = style({ width: '61%' });

export const acCol = style({ width: '6%' });
export const criterionCol = style({ width: '36%' });
export const testCol = style({ width: '38%' });
export const mapResultCol = style({ width: '20%' });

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
