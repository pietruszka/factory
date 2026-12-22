import { style, styleVariants } from '@vanilla-extract/css';

import { vars } from '../../theme.css';

const cardColumns = '40px minmax(16rem, 1fr) 308px minmax(8.5rem, 11rem) 7.5rem 7.25rem 4.5rem';

export const headingRow = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'flex-start',
  gap: '24px',
});

export const eyebrow = style({
  margin: 0,
  fontSize: vars.fontSize.sm,
  fontWeight: 500,
  letterSpacing: '0.12em',
  textTransform: 'uppercase',
  color: vars.color.accentText,
});

export const title = style({
  margin: '6px 0 0',
  fontSize: vars.fontSize.title,
  fontWeight: 600,
  letterSpacing: '-0.8px',
  lineHeight: 1.2,
});

export const lede = style({
  maxWidth: '790px',
  margin: '8px 0 0',
  fontSize: vars.fontSize.section,
  lineHeight: 1.35,
  color: vars.color.text2,
});

export const tiles = style({
  display: 'flex',
  gap: vars.space.md,
  flexShrink: 0,
});

export const tile = style({
  width: 'max-content',
  minWidth: '178px',
  minHeight: '92px',
  padding: '12px 14px',
  backgroundColor: vars.color.panel,
  backgroundImage: `linear-gradient(to bottom, ${vars.color.sheen}, transparent 40%)`,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
});

export const tileHeading = style({
  margin: 0,
  fontSize: vars.fontSize.micro,
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  color: vars.color.muted,
});

export const tileCount = style({
  margin: '4px 0 0',
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.metric,
  fontWeight: 600,
  lineHeight: 1.15,
});

export const tileSub = style({
  margin: '2px 0 0',
  fontSize: vars.fontSize.sm,
  color: vars.color.muted,
  whiteSpace: 'nowrap',
});

export const filters = style({
  display: 'flex',
  alignItems: 'center',
  gap: '18px',
  marginTop: vars.space.xxl,
});

export const filterCluster = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.space.sm,
});

export const filterLabel = style({
  fontSize: vars.fontSize.micro,
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  color: vars.color.muted,
});

export const chips = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.space.xs,
});

const chipBase = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.space.xs,
  height: '30px',
  padding: '0 10px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.panel,
  color: vars.color.text2,
  fontSize: '13px',
  cursor: 'pointer',
} as const;

export const chip = style(chipBase);

export const chipOn = style({
  ...chipBase,
  background: vars.color.accentSoft,
  borderColor: vars.color.accentBorder,
  color: vars.color.text,
});

export const chipCount = style({
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  color: vars.color.muted,
});

export const dot = style({
  width: '6px',
  height: '6px',
  borderRadius: '50%',
  flexShrink: 0,
});

export const dotTone = styleVariants({
  live: { background: vars.color.accent },
  human: { background: vars.color.violetText },
  ok: { background: vars.color.ok },
  attention: { background: vars.color.err },
  amber: { background: vars.color.warn },
  neutral: { background: vars.color.muted },
});

export const searchWrap = style({
  position: 'relative',
  width: '220px',
  marginLeft: 'auto',
});

export const searchIcon = style({
  position: 'absolute',
  left: '12px',
  top: '9px',
  color: vars.color.muted,
  pointerEvents: 'none',
});

export const search = style({
  width: '100%',
  height: '30px',
  padding: '0 10px 0 30px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.borderStrong}`,
  background: vars.color.panel,
  color: 'inherit',
  fontFamily: vars.font.mono,
  fontSize: '13px',
});

export const columns = style({
  display: 'grid',
  gridTemplateColumns: cardColumns,
  columnGap: vars.space.lg,
  margin: '22px 0 8px',
  padding: '0 20px',
  fontSize: vars.fontSize.micro,
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  color: vars.color.muted,
});

export const runHeading = style({
  gridColumn: '1 / span 2',
});

export const cards = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
});

export const card = style({
  display: 'grid',
  gridTemplateColumns: cardColumns,
  columnGap: vars.space.lg,
  alignItems: 'center',
  minHeight: '100px',
  padding: '12px 20px',
  backgroundColor: vars.color.panel,
  backgroundImage: `linear-gradient(to bottom, ${vars.color.sheen}, transparent 40%)`,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
  color: 'inherit',
  textDecoration: 'none',
  selectors: {
    '&[data-live="true"]': {
      borderColor: vars.color.accentBorder,
    },
  },
});

export const flowCol = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: vars.space.xxs,
});

export const flow = style({
  width: '40px',
  height: '40px',
  margin: 0,
  display: 'grid',
  placeItems: 'center',
  borderRadius: vars.radius.control,
  border: `1px solid ${vars.color.borderStrong}`,
  background: vars.color.panel2,
  fontFamily: vars.font.mono,
});

export const flowEmpty = style({
  background: vars.color.panel,
  borderColor: vars.color.border,
});

export const tier = style({
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  color: vars.color.muted,
  selectors: {
    '&[data-tier="T2"]': { color: vars.color.warn },
  },
});

export const identity = style({
  minWidth: 0,
});

export const titleLine = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: vars.space.sm,
  margin: 0,
});

export const cardTitle = style({
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.section,
  fontWeight: 600,
});

export const repo = style({
  margin: 0,
  fontSize: '13px',
  color: vars.color.muted,
});

export const summary = style({
  margin: '2px 0 0',
  fontSize: vars.fontSize.body,
});

export const meta = style({
  margin: '2px 0 0',
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  color: vars.color.muted,
});

export const laneBlock = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.xs,
});

export const fixLoops = style({
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  color: vars.color.warn,
});

export const lanes = style({
  display: 'flex',
  gap: vars.space.xxs,
  margin: 0,
  padding: 0,
  listStyle: 'none',
});

export const lane = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.xxs,
  width: '48px',
  fontFamily: vars.font.mono,
  fontSize: '10px',
  color: vars.color.muted,
});

export const laneBar = style({
  display: 'block',
  width: '48px',
  height: '6px',
  borderRadius: vars.radius.badge,
});

export const laneState = styleVariants({
  pending: { background: 'transparent', boxShadow: `inset 0 0 0 1px ${vars.color.borderStrong}` },
  running: { background: vars.color.accent },
  done: { background: vars.color.ok },
  failed: { background: vars.color.err },
});

export const statusBlock = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: vars.space.xxs,
});

export const status = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.space.xs,
  margin: 0,
  borderRadius: vars.radius.badge,
  borderStyle: 'solid',
  borderWidth: '1px',
  padding: '2px 8px',
  fontSize: vars.fontSize.mono,
  fontFamily: vars.font.mono,
  '::before': {
    content: '""',
    width: '6px',
    height: '6px',
    borderRadius: '50%',
    background: 'currentColor',
  },
});

export const statusVariant = styleVariants({
  live: { color: vars.color.accentText, background: vars.color.accentSoft, borderColor: vars.color.accentBorder },
  human: { color: vars.color.violetText, background: vars.color.violetSoft, borderColor: vars.color.violetBorder },
  ok: { color: vars.color.ok, background: vars.color.okSoft, borderColor: vars.color.ok },
  attention: { color: vars.color.err, background: vars.color.errSoft, borderColor: vars.color.err },
  solid: { color: vars.color.bg, background: vars.color.err, borderColor: vars.color.err },
  amber: { color: vars.color.warn, background: vars.color.warnSoft, borderColor: vars.color.warn },
  neutral: { color: vars.color.muted, background: vars.color.panel2, borderColor: vars.color.borderStrong },
});

export const subline = style({
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  color: vars.color.muted,
});

export const metric = style({
  margin: 0,
  textAlign: 'right',
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.body,
  whiteSpace: 'nowrap',
});

export const metricLabel = style({
  margin: '2px 0 0',
  textAlign: 'right',
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  color: vars.color.muted,
});

export const footer = style({
  display: 'flex',
  justifyContent: 'space-between',
  gap: '24px',
  marginTop: vars.space.xxl,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});
