import { style } from '@vanilla-extract/css';

import { vars } from '../../theme.css';

const sheen = `linear-gradient(to bottom, ${vars.color.sheen}, transparent 40%)`;

export const page = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '14px',
});

export const layout = style({
  display: 'grid',
  // 512px is the mockup rail. It shrinks before the columns stack.
  gridTemplateColumns: 'minmax(0, 1fr) minmax(280px, 512px)',
  gap: '24px',
  alignItems: 'start',
  '@media': {
    '(max-width: 980px)': { gridTemplateColumns: 'minmax(0, 1fr)' },
  },
});

export const main = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '28px',
  minWidth: 0,
});

export const rail = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '14px',
});

export const stack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '16px',
});

export const sectionHead = style({
  display: 'flex',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: '12px',
});

export const note = style({
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '12px',
});

export const roleChip = style({
  display: 'inline-flex',
  alignItems: 'center',
  height: '24px',
  margin: 0,
  padding: '0 8px',
  borderRadius: vars.radius.badge,
  border: `1px solid ${vars.color.ok}`,
  color: vars.color.ok,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const loopChip = style({
  display: 'inline-flex',
  alignItems: 'center',
  height: '24px',
  margin: 0,
  padding: '0 8px',
  borderRadius: vars.radius.badge,
  background: vars.color.warnSoft,
  color: vars.color.warn,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const attempts = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '8px',
});

export const attempt = style({
  display: 'inline-flex',
  alignItems: 'center',
  height: '30px',
  padding: '0 10px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.panel,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
  textDecoration: 'none',
  selectors: {
    '&[aria-current="page"]': {
      borderColor: vars.color.accentBorder,
      background: vars.color.accentSoft,
      color: vars.color.accentText,
    },
  },
});

export const card = style({
  backgroundColor: vars.color.panel,
  backgroundImage: sheen,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
});

export const code = style({
  margin: 0,
  maxHeight: '280px',
  overflow: 'auto',
  padding: '14px 16px',
  whiteSpace: 'pre-wrap',
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
  lineHeight: '20px',
});

export const prose = style({
  margin: 0,
  padding: '4px 16px 14px',
  color: vars.color.text2,
  fontSize: '14px',
  lineHeight: '22px',
  whiteSpace: 'pre-wrap',
});

export const kicker = style({
  margin: '14px 16px 0',
  color: vars.color.muted,
  fontSize: '11px',
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
});

export const kickerInline = style({
  margin: 0,
  color: vars.color.muted,
  fontSize: '11px',
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
});

export const outputsBody = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '8px',
  padding: '14px 16px',
});

export const outputsCount = style({
  margin: 0,
  color: vars.color.text,
  fontSize: '22px',
  fontWeight: 600,
  lineHeight: '29px',
});

export const countLine = style({
  display: 'flex',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: '12px',
});

export const countPair = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: '12px',
  minWidth: 0,
});

export const plusInline = style({
  color: vars.color.ok,
});

export const minusInline = style({
  color: vars.color.err,
});

export const findingsEnd = style({
  textAlign: 'right',
});

export const outputsFile = style({
  minWidth: 0,
  overflowWrap: 'anywhere',
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const outputsMeta = style({
  margin: 0,
  color: vars.color.text2,
  fontSize: '14px',
  lineHeight: '22px',
});

export const outputsLink = style({
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const diffLine = style({
  margin: 0,
  padding: '14px 16px 0',
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
  whiteSpace: 'pre-wrap',
});

export const planTable = style({
  tableLayout: 'fixed',
});

export const planCell = style({
  padding: '10px 12px',
  borderBottom: `1px solid ${vars.color.border}`,
  textAlign: 'left',
  verticalAlign: 'top',
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
  overflowWrap: 'anywhere',
});

export const acCell = style({
  width: '96px',
  whiteSpace: 'nowrap',
});

export const criterion = style({
  fontFamily: vars.font.text,
});

export const costLine = style({
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: '8px',
  margin: '4px 0 0',
});

export const costFigure = style({
  fontFamily: vars.font.mono,
  fontSize: '32px',
  fontWeight: 600,
  lineHeight: 1.1,
});

export const severity = style({
  display: 'inline-flex',
  alignItems: 'center',
  height: '22px',
  padding: '0 8px',
  borderRadius: vars.radius.badge,
  selectors: {
    '&[data-severity="blocking"]': { color: vars.color.err, background: vars.color.errSoft },
    '&[data-severity="minor"]': { color: vars.color.muted, background: vars.color.panel2 },
  },
});

export const pill = style({
  display: 'inline-flex',
  alignItems: 'center',
  height: '22px',
  padding: '0 8px',
  borderRadius: vars.radius.badge,
  background: vars.color.warnSoft,
  color: vars.color.warn,
  fontFamily: vars.font.mono,
  fontSize: '11px',
});

export const railCard = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '12px',
  padding: '16px 18px',
  backgroundColor: vars.color.panel,
  backgroundImage: sheen,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
});

export const kvList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '8px',
});

export const kv = style({
  display: 'flex',
  justifyContent: 'space-between',
  gap: '12px',
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
  lineHeight: '16px',
});

export const kvKey = style({
  color: vars.color.muted,
});

export const tokenList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '7px',
});

export const tokenRow = style({
  display: 'grid',
  gridTemplateColumns: '8px auto minmax(0, 1fr)',
  alignItems: 'center',
  gap: '8px',
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
  lineHeight: '17px',
});

export const tokenName = style({
  whiteSpace: 'nowrap',
});

export const tokenValue = style({
  justifySelf: 'end',
  textAlign: 'right',
  whiteSpace: 'nowrap',
  color: vars.color.text,
  fontVariantNumeric: 'tabular-nums',
});

// Cache read is accent at 35% in the mockup. accentBorder is the 34% accent token.
const tokenTone = {
  background: vars.color.muted,
  selectors: {
    '&[data-tone="input"]': { background: vars.color.accent },
    '&[data-tone="output"]': { background: vars.color.text },
    '&[data-tone="cache-read"]': { background: vars.color.accentBorder },
    '&[data-tone="cache-write"]': { background: vars.color.muted },
    '&[data-tone="reasoning"]': { background: vars.color.text2 },
  },
};

export const swatch = style({
  width: '8px',
  height: '8px',
  borderRadius: '2px',
  ...tokenTone,
});

export const bar = style({
  display: 'flex',
  height: '10px',
  gap: '2px',
});

export const segment = style({
  height: '100%',
  minWidth: '2px',
  borderRadius: '2px',
  ...tokenTone,
});

export const track = style({
  position: 'relative',
  height: '8px',
  borderRadius: vars.radius.badge,
  background: vars.color.panel2,
  overflow: 'hidden',
});

export const fill = style({
  display: 'block',
  height: '100%',
  background: vars.color.accent,
});

export const mark = style({
  position: 'absolute',
  top: 0,
  bottom: 0,
  left: '80%',
  width: '1px',
  background: vars.color.warn,
});

export const command = style({
  margin: 0,
  // shortcut: the box scrolls the whole command, clip to the argv when the process row stores it apart from the prompt
  maxHeight: '72px',
  overflow: 'auto',
  padding: '10px 12px',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  color: vars.color.text2,
  background: vars.color.panel2,
  borderRadius: vars.radius.chip,
  fontFamily: vars.font.mono,
  fontSize: '11.5px',
  lineHeight: '18px',
});

export const percent = style({
  margin: '4px 0 0',
  fontFamily: vars.font.mono,
  fontSize: '28px',
  fontWeight: 600,
  lineHeight: 1.1,
});

export const percentNote = style({
  margin: '0 0 8px 10px',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const percentRow = style({
  display: 'flex',
  alignItems: 'baseline',
});

export const outputsPad = style({
  paddingBottom: '12px',
});

export const stoppedCard = style({
  paddingBottom: '10px',
  overflow: 'hidden',
  backgroundColor: vars.color.panel,
  backgroundImage: sheen,
  border: `1px solid ${vars.color.border}`,
  borderLeft: `3px solid ${vars.color.err}`,
  borderRadius: vars.radius.card,
});

export const stoppedTitle = style({
  margin: '16px 18px 2px',
  color: vars.color.err,
  fontFamily: vars.font.mono,
  fontSize: '11px',
  fontWeight: 500,
  letterSpacing: '0.08em',
});

export const labelRow = style({
  display: 'grid',
  gridTemplateColumns: '140px minmax(0, auto) minmax(0, 1fr)',
  alignItems: 'center',
  columnGap: '12px',
  minHeight: '36px',
  padding: '2px 18px',
});

export const rowValue = style({
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const accentValue = style({
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const rowAside = style({
  justifySelf: 'end',
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '12px',
  textAlign: 'right',
});

export const statusPill = style({
  display: 'inline-flex',
  alignItems: 'center',
  height: '24px',
  margin: 0,
  padding: '0 10px',
  border: '1px solid transparent',
  borderRadius: vars.radius.badge,
  fontFamily: vars.font.mono,
  fontSize: '12px',
  lineHeight: '24px',
  whiteSpace: 'nowrap',
  selectors: {
    '&[data-variant="live"]': {
      color: vars.color.accentText,
      background: vars.color.accentSoft,
      borderColor: vars.color.accentBorder,
    },
    '&[data-variant="human"]': {
      color: vars.color.violetText,
      background: vars.color.violetSoft,
      borderColor: vars.color.violetBorder,
    },
    '&[data-variant="ok"]': {
      color: vars.color.ok,
      background: vars.color.okSoft,
      borderColor: 'color-mix(in srgb, currentColor 40%, transparent)',
    },
    '&[data-variant="attention"]': {
      color: vars.color.err,
      background: vars.color.errSoft,
      borderColor: 'color-mix(in srgb, currentColor 40%, transparent)',
    },
    '&[data-variant="solid"]': {
      color: vars.color.bg,
      background: vars.color.err,
      borderColor: vars.color.err,
    },
    '&[data-variant="amber"]': {
      color: vars.color.warn,
      background: vars.color.warnSoft,
      borderColor: 'color-mix(in srgb, currentColor 40%, transparent)',
    },
    '&[data-variant="neutral"]': {
      color: vars.color.muted,
      background: vars.color.panel2,
      borderColor: vars.color.borderStrong,
    },
  },
});

export const liveDot = style({
  display: 'inline-block',
  width: '8px',
  height: '8px',
  marginRight: '8px',
  borderRadius: '999px',
  background: vars.color.accent,
  verticalAlign: 'middle',
});

export const pendingHead = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  gap: '12px',
  padding: '16px 18px 4px',
});

export const pendingTitle = style({
  margin: 0,
  color: vars.color.text,
  fontSize: '18px',
  fontWeight: 600,
  lineHeight: '24px',
});

export const sinceLine = style({
  margin: 0,
  color: vars.color.text2,
  fontSize: '14px',
  lineHeight: '22px',
});

export const pendingRow = style({
  display: 'grid',
  gridTemplateColumns: '140px auto minmax(0, 1fr)',
  alignItems: 'center',
  columnGap: '12px',
  minHeight: '32px',
  padding: '0 18px',
});

export const pendingWord = style({
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '12px',
});

export const skeleton = style({
  display: 'block',
  width: '100%',
  maxWidth: '420px',
  height: '12px',
  borderRadius: '6px',
  background: vars.color.panel2,
  selectors: {
    '&[data-span="short"]': { maxWidth: '320px' },
  },
});

export const deltaRow = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  gap: '8px',
  padding: '16px 18px 8px',
});

export const deltaFigure = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: '10px',
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: '20px',
  fontWeight: 600,
  lineHeight: '29px',
});

export const plus = style({
  color: vars.color.ok,
});

export const minus = style({
  color: vars.color.err,
});

export const filePill = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '12px',
  minHeight: '36px',
  margin: '0 18px 8px',
  padding: '0 14px',
  background: vars.color.panel2,
  borderRadius: vars.radius.chip,
});

export const fileKind = style({
  flexShrink: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const reviewHead = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  gap: '12px',
  padding: '16px 18px 0',
});

export const reviewCount = style({
  margin: 0,
  color: vars.color.text,
  fontSize: '16px',
  fontWeight: 600,
  lineHeight: '24px',
});

export const reviewScope = style({
  margin: '8px 18px 0',
  color: vars.color.text2,
  fontSize: '14px',
  lineHeight: '22px',
});

export const findingsWrap = style({
  margin: '8px 18px 0',
  overflow: 'auto',
});

export const tabs = style({
  display: 'flex',
  gap: '8px',
});

export const tab = style({
  margin: 0,
  padding: '6px 10px',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  background: 'transparent',
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const tabOn = style({
  margin: 0,
  padding: '6px 10px',
  border: `1px solid ${vars.color.accentBorder}`,
  borderRadius: vars.radius.chip,
  background: vars.color.accentSoft,
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});

export const filterRow = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '8px',
  alignItems: 'center',
});

export const convMeta = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '12px',
  alignItems: 'center',
});

export const rowBlock = style({
  margin: '8px 0',
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: '13px',
});

export const convBanner = style({
  margin: '12px 0 0',
  padding: '10px 12px',
  border: `1px solid ${vars.color.warn}`,
  borderRadius: vars.radius.chip,
  color: vars.color.warn,
  fontFamily: vars.font.mono,
  fontSize: '12.5px',
});
