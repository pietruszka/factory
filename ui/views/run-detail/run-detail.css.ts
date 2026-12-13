import { style } from '@vanilla-extract/css';

import { vars } from '../../theme.css';

const sheen = `linear-gradient(to bottom, ${vars.color.sheen}, transparent 40%)`;

/** Label column shared by the axis and the lanes. The band's left offset uses the same length. */
export const laneGutter = '110px';

export const page = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '18px',
});

export const crumb = style({
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  margin: 0,
  color: vars.color.muted,
  fontSize: '13px',
});

export const crumbLink = style({
  color: vars.color.accentText,
  textDecoration: 'none',
});

export const stepLink = style({
  color: vars.color.accentText,
  textDecoration: 'none',
});

export const titleRow = style({
  display: 'flex',
  alignItems: 'baseline',
  flexWrap: 'wrap',
  gap: '14px',
});

export const title = style({
  margin: 0,
  fontSize: '34px',
  fontWeight: 600,
  letterSpacing: '-0.8px',
  lineHeight: 1.15,
});

export const summary = style({
  margin: 0,
  color: vars.color.text2,
  fontSize: '22px',
  fontWeight: 500,
  lineHeight: 1.2,
});

export const meta = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '8px 14px',
  margin: 0,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const identity = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  height: '24px',
  padding: '0 8px',
  borderRadius: vars.radius.badge,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.panel,
});

export const identityKey = style({
  color: vars.color.muted,
});

export const metaItem = style({
  display: 'inline-flex',
  alignItems: 'baseline',
  gap: '6px',
});

export const metaKey = style({
  color: vars.color.muted,
});

export const prLink = style({
  color: vars.color.accentText,
});

export const draft = style({
  color: vars.color.muted,
});

export const tabs = style({
  display: 'flex',
  alignItems: 'center',
  gap: '22px',
  position: 'relative',
  borderBottom: `1px solid ${vars.color.border}`,
});

export const tabButton = style({
  margin: 0,
  padding: 0,
  border: 'none',
  background: 'none',
  font: 'inherit',
  cursor: 'pointer',
  textDecoration: 'none',
});

export const tab = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '8px',
  height: '40px',
  color: vars.color.muted,
  fontSize: '14px',
});

export const tabOn = style({
  display: 'inline-flex',
  alignItems: 'center',
  height: '40px',
  color: vars.color.text,
  fontSize: '14px',
});

export const tabMark = style({
  position: 'absolute',
  left: 0,
  bottom: 0,
  height: '2px',
  background: vars.color.accent,
  pointerEvents: 'none',
  '@media': {
    '(prefers-reduced-motion: no-preference)': {
      transition: 'transform 220ms ease-out, width 220ms ease-out',
    },
  },
});

export const tiles = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
  gap: '12px',
});

export const tile = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '2px',
  minHeight: '96px',
  padding: '14px 16px',
  backgroundColor: vars.color.panel,
  backgroundImage: sheen,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
});

export const tileLabel = style({
  margin: 0,
  color: vars.color.muted,
  fontSize: '11px',
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
});

export const figure = style({
  margin: '4px 0 0',
  fontFamily: vars.font.mono,
  fontSize: '28px',
  fontWeight: 600,
  lineHeight: 1.15,
});

export const sub = style({
  margin: '2px 0 0',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '12px',
  whiteSpace: 'nowrap',
});

export const badge = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  height: '24px',
  margin: 0,
  padding: '0 8px',
  borderRadius: vars.radius.badge,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
  '::before': {
    content: '""',
    width: '6px',
    height: '6px',
    borderRadius: '50%',
    background: 'currentColor',
    flexShrink: 0,
  },
  selectors: {
    '&[data-variant="live"]': { color: vars.color.accentText, background: vars.color.accentSoft },
    '&[data-variant="human"]': { color: vars.color.violetText, background: vars.color.violetSoft },
    '&[data-variant="ok"]': { color: vars.color.ok, background: vars.color.okSoft },
    '&[data-variant="attention"]': { color: vars.color.err, background: vars.color.errSoft },
    '&[data-variant="solid"]': { color: vars.color.bg, background: vars.color.err },
    '&[data-variant="amber"]': { color: vars.color.warn, background: vars.color.warnSoft },
    '&[data-variant="neutral"]': { color: vars.color.muted, background: vars.color.panel2 },
  },
});

export const stepsCard = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
  marginTop: '22px',
});

export const stepsHead = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: '12px',
});

export const heading = style({
  margin: 0,
  fontSize: '16px',
  fontWeight: 600,
});

export const stepsNote = style({
  margin: 0,
  color: vars.color.muted,
  fontSize: '13px',
});

export const logFilters = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '8px 12px',
});

export const logLabel = style({
  color: vars.color.muted,
  fontSize: '11px',
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
});

export const logChip = style({
  height: '30px',
  padding: '0 10px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.panel,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
  selectors: {
    '&[aria-pressed="true"]': {
      borderColor: vars.color.accentBorder,
      background: vars.color.accentSoft,
      color: vars.color.accentText,
    },
  },
});

export const logSelect = style({
  height: '30px',
  padding: '0 8px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.panel2,
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const logFollow = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '8px',
  marginLeft: 'auto',
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const logCheck = style({
  width: '16px',
  height: '16px',
  margin: 0,
  accentColor: vars.color.accent,
});

export const logApproval = style({
  color: vars.color.violetText,
});

export const tableWrap = style({
  overflow: 'auto',
  background: vars.color.panel,
  border: `1px solid ${vars.color.border}`,
  borderRadius: '12px',
});

export const table = style({
  width: '100%',
  borderCollapse: 'collapse',
  fontSize: '13px',
});

export const cell = style({
  padding: '10px 12px',
  borderBottom: `1px solid ${vars.color.border}`,
  textAlign: 'left',
  fontFamily: vars.font.mono,
  verticalAlign: 'middle',
  whiteSpace: 'nowrap',
});

export const head = style({
  color: vars.color.muted,
  fontFamily: vars.font.text,
  fontSize: '11px',
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
});

export const logTable = style({
  fontSize: '12.5px',
});

export const logHead = style({
  background: vars.color.panel2,
  selectors: {
    '&:first-child': { borderTopLeftRadius: '11px' },
    '&:last-child': { borderTopRightRadius: '11px' },
  },
});

export const logId = style({
  color: vars.color.muted,
});

export const logDetail = style({
  fontFamily: vars.font.text,
  fontSize: '13px',
});

export const logBadge = style({
  height: '22px',
  fontSize: '12px',
});

export const total = style({
  fontWeight: 600,
});

export const timeline = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '12px',
  marginTop: '16px',
  padding: '18px 20px 8px',
  backgroundColor: vars.color.panel,
  backgroundImage: sheen,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.panel,
});

export const timelineHead = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: '16px',
  flexWrap: 'wrap',
});

export const timelineTitle = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: '12px',
  margin: 0,
});

export const timelineMeta = style({
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

const swatch = {
  content: '""',
  width: '16px',
  height: '10px',
  borderRadius: '3px',
  flexShrink: 0,
} as const;

const legendItem = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '8px',
  color: vars.color.text2,
  fontSize: '12px',
} as const;

export const legend = style({
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: '14px',
});

export const legendAgent = style({
  ...legendItem,
  '::before': { ...swatch, background: vars.color.accentSoft, border: `1px solid ${vars.color.accentBorder}` },
});

export const legendCode = style({
  ...legendItem,
  '::before': { ...swatch, background: vars.color.panel2, border: `1px solid ${vars.color.borderStrong}` },
});

export const legendFailed = style({
  ...legendItem,
  '::before': { ...swatch, background: vars.color.errSoft, border: `1px solid ${vars.color.err}` },
});

export const legendHuman = style({
  ...legendItem,
  '::before': { ...swatch, background: vars.color.violetSoft, border: `1px dashed ${vars.color.violetBorder}` },
});

export const legendContext = style({
  ...legendItem,
  '::before': {
    ...swatch,
    height: '3px',
    borderRadius: '1px',
    background: vars.color.accent,
  },
});

export const plot = style({
  position: 'relative',
});

export const axisRow = style({
  display: 'grid',
  gridTemplateColumns: `${laneGutter} 1fr`,
  height: '18px',
});

export const axisTrack = style({
  position: 'relative',
});

export const tick = style({
  position: 'absolute',
  top: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '11px',
  whiteSpace: 'nowrap',
});

export const tickEnd = style({
  transform: 'translateX(-100%)',
});

export const gridline = style({
  position: 'absolute',
  top: 0,
  bottom: 0,
  width: '1px',
  background: vars.color.border,
  pointerEvents: 'none',
});

export const gap = style({
  position: 'absolute',
  top: 0,
  bottom: 0,
  zIndex: 1,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '8px 6px',
  boxSizing: 'border-box',
  overflow: 'hidden',
  color: vars.color.muted,
  backgroundImage: `repeating-linear-gradient(-45deg, transparent, transparent 5px, ${vars.color.border} 5px, ${vars.color.border} 6px)`,
  borderLeft: `1px solid ${vars.color.borderStrong}`,
  fontFamily: vars.font.mono,
  fontSize: '11px',
  lineHeight: 1.35,
  textAlign: 'center',
  pointerEvents: 'none',
});

export const endMark = style({
  position: 'absolute',
  top: 0,
  bottom: 0,
  zIndex: 3,
  width: 0,
  borderLeft: `1px solid ${vars.color.warn}`,
  pointerEvents: 'none',
  selectors: {
    '&[data-tone="refused"]': { borderLeftColor: vars.color.err },
  },
});

export const endWord = style({
  position: 'absolute',
  right: '8px',
  bottom: '28px',
  color: vars.color.warn,
  fontFamily: vars.font.mono,
  fontSize: '11px',
  whiteSpace: 'nowrap',
  selectors: {
    [`${endMark}[data-tone="refused"] &`]: { color: vars.color.err },
  },
});

export const lanes = style({
  display: 'flex',
  flexDirection: 'column',
});

export const lane = style({
  display: 'grid',
  gridTemplateColumns: `${laneGutter} 1fr`,
  alignItems: 'start',
  minHeight: '56px',
  padding: '6px 0',
  borderTop: `1px solid ${vars.color.border}`,
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: '13px',
});

export const laneName = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '2px',
  paddingTop: '4px',
});

export const laneKind = style({
  color: vars.color.muted,
  fontSize: '11px',
});

export const track = style({
  position: 'relative',
  height: '48px',
});

const pillBase = {
  position: 'relative' as const,
  display: 'flex',
  alignItems: 'center',
  gap: '4px',
  width: '100%',
  minWidth: 0,
  height: '24px',
  padding: '0 8px',
  boxSizing: 'border-box' as const,
  overflow: 'hidden',
  borderRadius: '6px',
  fontFamily: vars.font.mono,
  fontSize: '12px',
  whiteSpace: 'nowrap' as const,
};

export const bar = style({
  position: 'absolute',
  top: '2px',
  zIndex: 2,
  minWidth: 0,
});

export const pill = style({
  ...pillBase,
  color: vars.color.accentText,
  background: vars.color.accentSoft,
  border: `1px solid ${vars.color.accentBorder}`,
});

export const pillFailed = style({
  ...pillBase,
  color: vars.color.err,
  background: vars.color.errSoft,
  border: `1px solid ${vars.color.err}`,
});

export const caption = style({
  display: 'block',
  marginTop: '2px',
  color: vars.color.muted,
  fontSize: '11px',
  lineHeight: 1.2,
  whiteSpace: 'nowrap',
  selectors: {
    [`${bar}[data-edge="end"] &`]: { textAlign: 'right' },
  },
});

export const contextTrack = style({
  position: 'absolute',
  left: '4px',
  right: '4px',
  bottom: '2px',
  height: '2px',
  background: vars.color.borderStrong,
});

export const contextLine = style({
  display: 'block',
  height: '2px',
  background: vars.color.accent,
});

export const marker = style({
  position: 'absolute',
  top: '8px',
  zIndex: 2,
  display: 'flex',
  alignItems: 'center',
  gap: '6px',
  color: vars.color.muted,
  fontSize: '11px',
  whiteSpace: 'nowrap',
  '::before': {
    content: '""',
    width: '6px',
    height: '6px',
    background: 'currentColor',
    transform: 'rotate(45deg)',
    flexShrink: 0,
  },
  selectors: {
    '&[data-tone="failed"]': { color: vars.color.err },
    '&[data-edge="end"]': { flexDirection: 'row-reverse', transform: 'translateX(-100%)' },
  },
});

export const band = style({
  position: 'absolute',
  top: 0,
  bottom: 0,
  zIndex: 1,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '8px 4px 28px',
  boxSizing: 'border-box',
  color: vars.color.violetText,
  background: vars.color.violetSoft,
  border: `1px dashed ${vars.color.violetBorder}`,
  fontFamily: vars.font.mono,
  fontSize: '11px',
  lineHeight: 1.35,
  textAlign: 'center',
  pointerEvents: 'none',
});

export const note = style({
  position: 'absolute',
  bottom: '10px',
  zIndex: 1,
  margin: 0,
  color: vars.color.violetText,
  fontFamily: vars.font.mono,
  fontSize: '11px',
  lineHeight: 1.3,
  textAlign: 'center',
  pointerEvents: 'none',
});

export const processLine = style({
  display: 'flex',
  alignItems: 'baseline',
  flexWrap: 'wrap',
  gap: '8px 14px',
  margin: 0,
  padding: '10px 14px',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  background: vars.color.panel,
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const processLabel = style({
  color: vars.color.muted,
  fontSize: '11px',
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
});

export const namedGaps = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
  margin: 0,
  padding: 0,
  listStyle: 'none',
});

export const namedGap = style({
  margin: 0,
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: '13px',
});
