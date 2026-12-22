import { style } from '@vanilla-extract/css';

import { microLabel } from '../../components/section-header.css';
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

export const tableWrap = style({
  overflow: 'auto',
  background: vars.color.panel,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.table,
});

export const table = style({
  width: '100%',
  borderCollapse: 'collapse',
  tableLayout: 'fixed',
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const cell = style({
  boxSizing: 'border-box',
  minHeight: '42px',
  padding: '10px 14px',
  borderBottom: 'none',
  boxShadow: `inset 0 -1px 0 ${vars.color.border}`,
  textAlign: 'left',
  verticalAlign: 'middle',
  lineHeight: '22px',
  whiteSpace: 'nowrap',
  selectors: {
    'tfoot &': { boxShadow: 'none' },
  },
});

export const head = style([microLabel, {
  minHeight: '36px',
  height: '36px',
  padding: '7px 14px',
  background: vars.color.panel2,
  fontFamily: vars.font.text,
  lineHeight: '22px',
}]);

export const gateCol = style({ width: '8.721%' });
export const commandCol = style({ width: '22.529%' });
export const exitCol = style({ width: '5.087%' });
export const checkCol = style({ width: '18.169%' });
export const durationCol = style({ width: '7.267%' });
export const evidenceCol = style({ width: '23.983%' });
export const resultCol = style({ width: '14.244%' });

export const verifierCol = style({ width: '22.590%' });
export const rowsCol = style({ width: '9.036%' });
export const lookedCol = style({ width: '39.458%' });
export const verifierResultCol = style({ width: '28.916%' });

export const acCol = style({ width: '10.174%' });
export const criterionCol = style({ width: '34.302%' });
export const testCol = style({ width: '41.279%' });
export const mapResultCol = style({ width: '14.245%' });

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
