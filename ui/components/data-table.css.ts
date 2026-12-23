import { style, styleVariants } from '@vanilla-extract/css';

import { vars } from '../theme.css';
import { microLabel } from './section-header.css';

const headCorners = {
  '&:first-child': { borderTopLeftRadius: '11px' },
  '&:last-child': { borderTopRightRadius: '11px' },
};

export const wrap = style({
  overflow: 'auto',
  background: vars.color.panel,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.table,
});

export const table = styleVariants({
  run: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: '13px',
  },
  gate: {
    width: '100%',
    borderCollapse: 'collapse',
    tableLayout: 'fixed',
    fontFamily: vars.font.mono,
    fontSize: vars.fontSize.mono,
  },
});

export const cell = styleVariants({
  run: {
    padding: '10px 14px',
    borderBottom: `1px solid ${vars.color.border}`,
    textAlign: 'left',
    fontFamily: vars.font.mono,
    verticalAlign: 'middle',
    whiteSpace: 'nowrap',
  },
  gate: {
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
  },
});

export const head = styleVariants({
  run: [microLabel, {
    background: vars.color.panel2,
    fontFamily: vars.font.mono,
    selectors: headCorners,
  }],
  gate: [microLabel, {
    minHeight: '36px',
    height: '36px',
    padding: '7px 14px',
    background: vars.color.panel2,
    fontFamily: vars.font.mono,
    lineHeight: '22px',
    selectors: headCorners,
  }],
});
