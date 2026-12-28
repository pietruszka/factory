import { style, styleVariants } from '@vanilla-extract/css';

import { vars } from '../theme.css';

const sheen = `linear-gradient(to bottom, ${vars.color.sheen}, transparent 40%)`;

export const surface = style({
  backgroundColor: vars.color.panel,
  backgroundImage: sheen,
  border: `1px solid ${vars.color.border}`,
});

export const radius = styleVariants({
  card: { borderRadius: vars.radius.card },
  panel: { borderRadius: vars.radius.panel },
  table: { borderRadius: vars.radius.table },
});

export const padding = styleVariants({
  listTile: { padding: '14px 16px' },
  listCard: { padding: '12px 20px' },
  runTile: { padding: '14px 16px' },
  timeline: { padding: '18px 20px 8px' },
  rail: { padding: '16px 18px' },
  stopped: { paddingBottom: '10px', overflow: 'hidden' },
  conv: { padding: '6px 16px 14px' },
  bar: { padding: '12px 20px' },
  document: { padding: '28px 31px 34px' },
  finding: { padding: '13px 17px 12px' },
  strip: { padding: '13px 20px' },
  refinement: { padding: '16px 19px 24px' },
});

export const tone = styleVariants({
  live: {
    selectors: {
      '&[data-live="true"]': { borderColor: vars.color.accentBorder },
    },
  },
  error: { borderLeft: `3px solid ${vars.color.err}` },
  code: { backgroundColor: vars.color.codeBg, backgroundImage: 'none' },
  page: { backgroundColor: vars.color.bg, backgroundImage: 'none' },
});
