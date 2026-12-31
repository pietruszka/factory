import { globalStyle, style } from '@vanilla-extract/css';

import { heading, microLabel } from '../../components/section-header.css';
import { vars } from '../../theme.css';

export { heading };

/** Label column shared by the axis and the lanes. The band's left offset uses the same length. */
export const laneGutter = '110px';

export const page = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '18px',
});

export const stepLink = style({
  color: vars.color.accentText,
  textDecoration: 'none',
});

export const identity = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.space.xs,
  height: '24px',
  padding: '0 8px',
  borderRadius: vars.radius.badge,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.panel,
});

export const prLink = style({
  color: vars.color.accentText,
});

export const draft = style({
  color: vars.color.muted,
});

export const tiles = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
  gap: vars.space.md,
});

const soft = (color: string) => `color-mix(in srgb, ${color} 40%, transparent)`;

/** `color` is the tone, and the border and the first Copy button follow it. */
export const nextBox = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'flex-start',
  justifyContent: 'space-between',
  gap: '12px 32px',
  padding: '16px 20px',
  borderRadius: vars.radius.table,
  border: `1px solid ${soft('currentColor')}`,
  background: vars.color.panel2,
  color: vars.color.text2,
  selectors: {
    '&[data-tone="attention"], &[data-tone="solid"]': { background: vars.color.errSoft, color: vars.color.err },
    '&[data-tone="amber"]': { background: vars.color.warnSoft, color: vars.color.warn },
    '&[data-tone="human"]': { background: vars.color.violetSoft, color: vars.color.violetText },
    '&[data-tone="ok"]': { background: vars.color.okSoft, color: vars.color.ok },
  },
});

export const nextTitle = style({
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  fontWeight: 700,
  textTransform: 'uppercase',
});

export const nextReason = style({
  margin: '8px 0 0',
  color: vars.color.text,
  fontSize: vars.fontSize.body,
  fontWeight: 600,
});

export const nextLinks = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '4px 14px',
  margin: '8px 0 0',
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  ':empty': { display: 'none' },
});

export const nextNote = style({
  maxWidth: '640px',
  margin: '8px 0 0',
  color: vars.color.text2,
  fontSize: '13px',
  lineHeight: 1.4,
  overflowWrap: 'anywhere',
});

export const nextLabel = style({
  margin: '0 0 8px',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  textTransform: 'uppercase',
});

export const nextRow = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '8px',
  selectors: { 'div:not(:last-child) > &': { marginBottom: '12px' } },
});

export const nextCommand = style({
  padding: '8px 14px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${soft('currentColor')}`,
  background: vars.color.codeBg,
  color: vars.color.codeText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  overflowWrap: 'anywhere',
});

/** The row in the selector makes it win over the own colours of `CopyButton`. */
export const nextCopy = style({ selectors: { [`${nextRow} > &`]: { borderColor: 'currentColor', color: 'inherit' } } });

export const stepsCard = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
  marginTop: '22px',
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

export const logLabel = microLabel;

export const logSelect = style({
  height: '30px',
  padding: '0 8px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.panel2,
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const logFollow = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.space.sm,
  marginLeft: 'auto',
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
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

export const logTable = style({
  tableLayout: 'fixed',
  fontSize: vars.fontSize.mono,
});

export const logColId = style({ width: '5%' });
export const logColTime = style({ width: '11%' });
export const logColStep = style({ width: '10%' });
export const logColRole = style({ width: '7%' });
export const logColType = style({ width: '9%' });
export const logColStatus = style({ width: '8%' });
export const logColTokens = style({ width: '11%' });
export const logColCost = style({ width: '10%' });
export const logColDetail = style({ width: '29%' });

export const logTimeHead = style({
  whiteSpace: 'normal',
  overflowWrap: 'anywhere',
});

export const logId = style({
  color: vars.color.muted,
});

export const logDetail = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.space.sm,
  minWidth: 0,
});

export const logDetailBody = style({
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
});

export const logExpand = style({
  flexShrink: 0,
  width: '32px',
  height: '36px',
  margin: '-8px -8px -8px 0',
  padding: 0,
  border: 'none',
  background: 'none',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  lineHeight: '36px',
  textAlign: 'center',
  cursor: 'pointer',
});

export const logExpandOpen = style({
  color: vars.color.text,
});

export const logOpen = style({
  background: vars.color.panel2,
});

export const logPanel = style({
  padding: '4px 14px 12px',
  whiteSpace: 'normal',
});

export const logNoRule = style({
  borderBottom: 'none',
});

export const logPayload = style({
  overflow: 'hidden',
  borderRadius: vars.radius.table,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.codeBg,
});

export const logTimes = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'flex-start',
  gap: vars.space.lg,
  minHeight: '37px',
  margin: 0,
  padding: '0 14px',
  borderBottom: `1px solid ${vars.color.border}`,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const logTimesTitle = style({
  minWidth: '300px',
});

export const logJson = style({
  margin: 0,
  padding: '12px 18px 14px',
  overflow: 'auto',
  color: vars.color.codeText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  whiteSpace: 'pre-wrap',
});

export const logRawHead = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.space.sm,
  minHeight: '37px',
  margin: 0,
  padding: '0 14px',
  borderBottom: `1px solid ${vars.color.border}`,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const logRawNote = style({
  margin: 0,
  padding: '0 18px 14px',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const logEmpty = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: vars.space.sm,
  margin: 0,
  color: vars.color.text2,
  fontSize: vars.fontSize.body,
});

export const logMalformed = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.space.sm,
});

export const total = style({
  fontWeight: 600,
});

export const partCell = style({
  background: vars.color.panel2,
  fontWeight: 600,
});

export const partName = style({
  marginRight: vars.space.md,
  color: vars.color.muted,
});

export const partTitle = style({
  fontFamily: vars.font.text,
  fontSize: vars.fontSize.body,
});

export const timeline = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.md,
  marginTop: vars.space.lg,
});

export const timelineHead = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: vars.space.lg,
  flexWrap: 'wrap',
});

export const timelineTitle = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: vars.space.md,
  margin: 0,
});

export const timelineMeta = style({
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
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
  gap: vars.space.sm,
  color: vars.color.text2,
  fontSize: vars.fontSize.sm,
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
  fontSize: vars.fontSize.micro,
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
  fontSize: vars.fontSize.micro,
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
  fontSize: vars.fontSize.micro,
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
  paddingTop: vars.space.xxs,
});

export const laneKind = style({
  color: vars.color.muted,
  fontSize: vars.fontSize.micro,
});

export const track = style({
  position: 'relative',
  minHeight: '48px',
});

const pillBase = {
  position: 'relative' as const,
  display: 'flex',
  alignItems: 'center',
  gap: vars.space.xxs,
  width: '100%',
  minWidth: 0,
  height: '24px',
  padding: '0 8px',
  boxSizing: 'border-box' as const,
  overflow: 'hidden',
  borderRadius: vars.radius.sm,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  whiteSpace: 'nowrap' as const,
};

export const bar = style({
  position: 'absolute',
  top: '2px',
  zIndex: 2,
  minWidth: 0,
  selectors: {
    '&:hover, &:focus-within': { zIndex: 6 },
  },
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

export const pillCode = style({
  ...pillBase,
  color: vars.color.codeText,
  background: vars.color.panel2,
  border: `1px solid ${vars.color.borderStrong}`,
});

/** The captions of a bar. At least as wide as its pill, whose padding and border take 18px, so that the tip stands clear of both. */
export const captionStack = style({
  position: 'absolute',
  top: '26px',
  left: 0,
  minWidth: 'max(100%, 18px)',
  display: 'flex',
  flexDirection: 'column',
  selectors: {
    [`${bar}[data-edge="end"] &`]: { left: 'auto', right: 0, alignItems: 'flex-end' },
  },
});

export const caption = style({
  display: 'block',
  marginTop: '2px',
  color: vars.color.muted,
  fontSize: vars.fontSize.micro,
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
  gap: vars.space.xs,
  color: vars.color.muted,
  fontSize: vars.fontSize.micro,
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
    '&:hover, &:focus-within': { zIndex: 6 },
  },
});

export const tip = style({
  display: 'none',
  position: 'absolute',
  top: 0,
  left: 'calc(100% + 8px)',
  zIndex: 6,
  flexDirection: 'column',
  gap: '2px',
  padding: '6px 8px',
  borderRadius: vars.radius.sm,
  border: `1px solid ${vars.color.border}`,
  // `panel2` is see-through in the dark theme, and the tip covers other captions.
  background: `linear-gradient(${vars.color.panel2}, ${vars.color.panel2}) ${vars.color.bg}`,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  lineHeight: 1.3,
  whiteSpace: 'nowrap',
  selectors: {
    [`${bar}:hover &, ${bar}:focus-within &, ${marker}:hover &, ${marker}:focus-within &`]: { display: 'flex' },
    [`${bar}[data-edge="end"] &, ${marker}[data-edge="end"] &`]: { left: 'auto', right: 'calc(100% + 8px)' },
    [`${captionStack} > &`]: { top: '-26px' },
  },
});

export const tipTitle = style({
  color: vars.color.accentText,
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
  fontSize: vars.fontSize.micro,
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
  fontSize: vars.fontSize.micro,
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
  fontSize: vars.fontSize.mono,
});

export const processLabel = style({
  color: vars.color.muted,
  fontSize: vars.fontSize.micro,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
});

export const namedGaps = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.xs,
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

export const worktreeStrip = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.sm,
  marginTop: '18px',
  marginBottom: '18px',
});

export const worktreeRow = style({
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: vars.space.md,
  minWidth: 0,
});

export const worktreeLabel = style([microLabel, {
  flexShrink: 0,
  width: '64px',
  fontFamily: vars.font.mono,
}]);

export const worktreeCode = style({
  display: 'inline-flex',
  alignItems: 'center',
  minWidth: 0,
  maxWidth: '100%',
  minHeight: '28px',
  padding: '4px 10px',
  overflow: 'hidden',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.codeBg,
  color: vars.color.codeText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  overflowWrap: 'anywhere',
});

export const worktreeCodeMuted = style({
  color: vars.color.muted,
});

export const worktreeHint = style({ color: vars.color.text2, fontSize: '13px' });

export const worktreeUrl = style({
  display: 'inline-flex',
  alignItems: 'center',
  flexShrink: 0,
  height: '24px',
  padding: '0 10px',
  borderRadius: vars.radius.table,
  border: `1px solid ${vars.color.accentBorder}`,
  background: vars.color.accentSoft,
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  fontWeight: 500,
  textDecoration: 'none',
  whiteSpace: 'nowrap',
});

export const reviewTab = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.lg,
  marginTop: '23px',
});

export const reviewCopy = style({
  marginLeft: '100px',
});

export const reviewProse = style({
  color: vars.color.text2,
  fontSize: vars.fontSize.body,
  lineHeight: '22px',
  overflowWrap: 'anywhere',
});

globalStyle(`${reviewProse} h1`, {
  margin: '0 0 14px',
  color: vars.color.text,
  fontSize: '18px',
  fontWeight: 600,
  lineHeight: '26px',
});

globalStyle(`${reviewProse} h2`, {
  margin: '18px 0 12px',
  color: vars.color.text,
  fontSize: '13px',
  fontWeight: 600,
  lineHeight: '20px',
});

globalStyle(`${reviewProse} h1 a`, { color: 'inherit', textDecoration: 'none' });
globalStyle(`${reviewProse} ul`, { margin: 0, paddingLeft: '18px' });
globalStyle(`${reviewProse} li + li`, { marginTop: '6px' });
globalStyle(`${reviewProse} li::marker`, { color: vars.color.muted });
globalStyle(`${reviewProse} p`, { margin: '10px 0 0' });
globalStyle(`${reviewProse} hr`, { height: '1px', margin: '16px 0 0', border: 'none', background: vars.color.border });
globalStyle(`${reviewProse} hr ~ p`, {
  marginTop: '15px',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  lineHeight: '16px',
});

export const reviewRaw = style({
  margin: 0,
  color: vars.color.codeText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  lineHeight: '20px',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
});

export const reviewMono = style({
  color: vars.color.codeText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  lineHeight: '19px',
});

export const reviewChip = style({
  margin: '0 4px',
  padding: '1px 5px',
  borderRadius: '4px',
  background: vars.color.panel2,
  color: vars.color.codeText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  lineHeight: '17px',
});

export const reviewGood = style({ color: vars.color.ok });
export const reviewWarn = style({ color: vars.color.warn });
export const reviewBad = style({ color: vars.color.err });
export const reviewAside = style({ color: vars.color.muted });

export const reviewDropped = style({
  display: 'inline-block',
  marginTop: '20px',
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  textDecoration: 'none',
});
