import { createVar, globalStyle, keyframes, style } from '@vanilla-extract/css';

import { vars } from '../../theme.css';

const sheen = `linear-gradient(to bottom, ${vars.color.sheen}, transparent 40%)`;

// Centre of the row's first line. Text rows are 16px. A tool or fold header is 36px. A result title sits 21px in.
const head = createVar();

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
  gap: vars.space.xxl,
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
  gap: vars.space.lg,
});

export const sectionHead = style({
  display: 'flex',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: vars.space.md,
});

export const note = style({
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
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
  fontSize: vars.fontSize.mono,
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
  fontSize: vars.fontSize.mono,
});

export const attempts = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.space.sm,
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
  fontSize: vars.fontSize.mono,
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
  fontSize: vars.fontSize.mono,
  lineHeight: '20px',
});

export const prose = style({
  margin: 0,
  padding: '4px 16px 14px',
  color: vars.color.text2,
  fontSize: vars.fontSize.body,
  lineHeight: '22px',
  whiteSpace: 'pre-wrap',
});

export const kicker = style({
  margin: '14px 16px 0',
  color: vars.color.muted,
  fontSize: vars.fontSize.micro,
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
});

export const kickerInline = style({
  margin: 0,
  color: vars.color.muted,
  fontSize: vars.fontSize.micro,
  fontWeight: 500,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
});

export const outputsBody = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.sm,
  padding: '14px 16px',
});

export const outputsCount = style({
  margin: 0,
  color: vars.color.text,
  fontSize: vars.fontSize.summary,
  fontWeight: 600,
  lineHeight: '29px',
});

export const countLine = style({
  display: 'flex',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: vars.space.md,
});

export const countPair = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: vars.space.md,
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
  fontSize: vars.fontSize.mono,
});

export const outputsMeta = style({
  margin: 0,
  color: vars.color.text2,
  fontSize: vars.fontSize.body,
  lineHeight: '22px',
});

export const outputsLink = style({
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const diffLine = style({
  margin: 0,
  padding: '14px 16px 0',
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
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
  fontSize: vars.fontSize.mono,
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
  gap: vars.space.sm,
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
  fontSize: vars.fontSize.micro,
});

export const railCard = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.md,
  padding: '16px 18px',
  backgroundColor: vars.color.panel,
  backgroundImage: sheen,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
});

export const kvList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.sm,
});

export const kv = style({
  display: 'flex',
  justifyContent: 'space-between',
  gap: vars.space.md,
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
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
  gap: vars.space.sm,
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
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
  fontSize: vars.fontSize.metric,
  fontWeight: 600,
  lineHeight: 1.1,
});

export const percentNote = style({
  margin: '0 0 8px 10px',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const percentRow = style({
  display: 'flex',
  alignItems: 'baseline',
});

export const outputsPad = style({
  paddingBottom: vars.space.md,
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
  fontSize: vars.fontSize.micro,
  fontWeight: 500,
  letterSpacing: '0.08em',
});

export const labelRow = style({
  display: 'grid',
  gridTemplateColumns: '140px minmax(0, auto) minmax(0, 1fr)',
  alignItems: 'center',
  columnGap: vars.space.md,
  minHeight: '36px',
  padding: '2px 18px',
});

export const planRule = style({
  height: '1px',
  margin: '4px 18px',
  background: vars.color.border,
});

export const planStates = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.sm,
  padding: '10px 18px 8px',
});

export const planStateRow = style({
  display: 'flex',
  alignItems: 'center',
  gap: '14px',
  minHeight: '24px',
});

export const planStateAside = style({
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  lineHeight: '24px',
});

export const rowValue = style({
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const accentValue = style({
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const rowAside = style({
  justifySelf: 'end',
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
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
  fontSize: vars.fontSize.sm,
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
  marginRight: vars.space.sm,
  borderRadius: vars.radius.badge,
  background: vars.color.accent,
  verticalAlign: 'middle',
});

export const pendingHead = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  gap: vars.space.md,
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
  fontSize: vars.fontSize.body,
  lineHeight: '22px',
});

export const pendingRow = style({
  display: 'grid',
  gridTemplateColumns: '140px auto minmax(0, 1fr)',
  alignItems: 'center',
  columnGap: vars.space.md,
  minHeight: '32px',
  padding: '0 18px',
});

export const pendingWord = style({
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const skeleton = style({
  display: 'block',
  width: '100%',
  maxWidth: '420px',
  height: '12px',
  borderRadius: vars.radius.sm,
  background: vars.color.panel2,
  selectors: {
    '&[data-span="short"]': { maxWidth: '320px' },
  },
});

export const deltaRow = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  gap: vars.space.sm,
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
  gap: vars.space.md,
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
  fontSize: vars.fontSize.mono,
});

export const reviewHead = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  gap: vars.space.md,
  padding: '16px 18px 0',
});

export const reviewCount = style({
  margin: 0,
  color: vars.color.text,
  fontSize: vars.fontSize.section,
  fontWeight: 600,
  lineHeight: '24px',
});

export const reviewScope = style({
  margin: '8px 18px 0',
  color: vars.color.text2,
  fontSize: vars.fontSize.body,
  lineHeight: '22px',
});

export const findingsWrap = style({
  margin: '8px 18px 0',
  overflow: 'auto',
});

export const tabCount = style({
  display: 'inline-flex',
  alignItems: 'center',
  height: '18px',
  padding: '0 6px',
  borderRadius: vars.radius.sm,
  border: `1px solid ${vars.color.accentBorder}`,
  background: vars.color.accentSoft,
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  fontWeight: 500,
});

export const tabMeta = style({
  marginLeft: 'auto',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

const chipBase = {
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

export const convChip = style(chipBase);

export const convChipOn = style({
  ...chipBase,
  background: vars.color.accentSoft,
  borderColor: vars.color.accentBorder,
  color: vars.color.text,
});

export const filterRow = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.space.sm,
  alignItems: 'center',
});

export const convSecrets = style({
  margin: '0 0 0 auto',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const expandLink = style({
  margin: '0 0 0 auto',
  padding: 0,
  border: 'none',
  background: 'none',
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  cursor: 'pointer',
});

export const convStack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '14px',
});

export const convMeta = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: vars.space.md,
  alignItems: 'center',
});

export const streamLive = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.space.sm,
  margin: 0,
  color: vars.color.ok,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const streamDot = style({
  width: '8px',
  height: '8px',
  borderRadius: '50%',
  background: vars.color.ok,
  flexShrink: 0,
});

export const convCount = style({
  margin: 0,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const pausedBadge = style({
  margin: 0,
  padding: '2px 8px',
  borderRadius: vars.radius.badge,
  background: vars.color.warnSoft,
  color: vars.color.warn,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const jumpPill = style({
  margin: 0,
  padding: '4px 12px',
  border: 'none',
  borderRadius: vars.radius.badge,
  background: vars.color.accent,
  color: vars.color.accentInk,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  cursor: 'pointer',
});

export const convCard = style({
  backgroundColor: vars.color.panel,
  backgroundImage: sheen,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
  padding: '6px 16px 14px',
});

export const convTrack = style({
  position: 'relative',
});

export const convRow = style({
  vars: { [head]: '16px' },
  display: 'grid',
  gridTemplateColumns: '14px minmax(0, 1fr) auto',
  columnGap: vars.space.md,
  alignItems: 'start',
  padding: '10px 0',
  position: 'relative',
  '::before': {
    content: '""',
    position: 'absolute',
    left: '6.5px',
    width: '1px',
    top: '0',
    bottom: '0',
    background: vars.color.border,
    zIndex: 0,
  },
  selectors: {
    '&:first-child::before': { top: `calc(10px + ${head} / 2)` },
    '&:last-child::before': { bottom: `calc(100% - 10px - ${head} / 2)` },
  },
});

export const convRowCard = style({
  vars: { [head]: '36px' },
});

export const convRowResult = style({
  vars: { [head]: '42px' },
});

export const convDot = style({
  width: '9px',
  height: '9px',
  marginTop: `calc((${head} - 9px) / 2)`,
  borderRadius: '50%',
  justifySelf: 'center',
  position: 'relative',
  zIndex: 1,
  background: vars.color.accent,
});

export const dotOk = style({ background: vars.color.ok });
export const dotWarn = style({ background: vars.color.warn });
export const dotErr = style({ background: vars.color.err });
export const dotMuted = style({ background: vars.color.muted });
export const dotViolet = style({ background: vars.color.violetText });
export const dotText = style({ background: vars.color.text2 });

export const convTime = style({
  height: head,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  lineHeight: head,
});

export const roleLabel = style({
  display: 'block',
  height: '16px',
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  fontWeight: 500,
  letterSpacing: '0.08em',
  lineHeight: '16px',
});

export const promptLabel = style([roleLabel, { color: vars.color.violetText }]);

export const labelMuted = style([roleLabel, { color: vars.color.muted }]);

export const promptHead = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '8px 12px',
  minHeight: '16px',
});

export const promptMeta = style({
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  lineHeight: '16px',
});

export const overviewLink = style({
  margin: '0 0 0 auto',
  padding: 0,
  border: 'none',
  background: 'none',
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  lineHeight: '16px',
  cursor: 'pointer',
});

export const codeWell = style({
  margin: '8px 0 0',
  maxHeight: '160px',
  overflow: 'auto',
  padding: '8px 14px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.bg,
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  lineHeight: '20px',
  whiteSpace: 'pre-wrap',
});

export const systemDetail = style({
  margin: '2px 0 0',
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  lineHeight: '20px',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

export const agentText = style({
  margin: '4px 0 0',
  color: vars.color.text,
  fontSize: vars.fontSize.body,
  lineHeight: '22px',
  whiteSpace: 'pre-wrap',
});

export const toolShell = style({
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  background: vars.color.panel2,
});

export const toolShellOpen = style({
  borderColor: `color-mix(in srgb, ${vars.color.accent} 25%, transparent)`,
});

export const toolButton = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.space.sm,
  width: '100%',
  height: '34px',
  margin: 0,
  padding: '0 10px',
  border: 'none',
  background: 'transparent',
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  textAlign: 'left',
  cursor: 'pointer',
  boxSizing: 'border-box',
});

export const toolMark = style({
  color: vars.color.muted,
  flexShrink: 0,
  display: 'inline-block',
  width: '8px',
  textAlign: 'center',
});

export const toolMarkOpen = style({ color: vars.color.accentText });

export const toolName = style({
  color: vars.color.text,
  flexShrink: 0,
});

export const toolArg = style({
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  color: vars.color.codeText,
});

export const toolPath = style([toolArg, { color: vars.color.synString }]);

export const toolPlain = style({ cursor: 'default' });

export const toolOk = style({
  marginLeft: 'auto',
  flexShrink: 0,
  color: vars.color.muted,
});

export const toolRun = style({
  marginLeft: 'auto',
  flexShrink: 0,
  color: vars.color.accentText,
});

export const toolWarn = style({
  marginLeft: 'auto',
  flexShrink: 0,
  color: vars.color.warn,
});

const spin = keyframes({
  to: { transform: 'rotate(360deg)' },
});

export const spinner = style({
  width: '10px',
  height: '10px',
  borderRadius: '50%',
  border: `1.5px solid ${vars.color.accentBorder}`,
  borderTopColor: vars.color.accent,
  flexShrink: 0,
  alignSelf: 'center',
  '@media': {
    '(prefers-reduced-motion: no-preference)': {
      animation: `${spin} 0.8s linear infinite`,
    },
  },
});

export const toolBody = style({
  padding: '0 10px 10px',
});

const okEdge = `color-mix(in srgb, ${vars.color.ok} 40%, transparent)`;
const errEdge = `color-mix(in srgb, ${vars.color.err} 40%, transparent)`;

// Longhands only. A `border` shorthand is emitted after `borderLeft` and wipes the 3px bar.
const resultBase = {
  borderRadius: vars.radius.chip,
  padding: '12px 14px',
  background: vars.color.okSoft,
  borderTop: `1px solid ${okEdge}`,
  borderRight: `1px solid ${okEdge}`,
  borderBottom: `1px solid ${okEdge}`,
  borderLeft: `3px solid ${vars.color.ok}`,
} as const;

export const resultCard = style(resultBase);

export const resultCardErr = style({
  ...resultBase,
  background: vars.color.errSoft,
  borderTop: `1px solid ${errEdge}`,
  borderRight: `1px solid ${errEdge}`,
  borderBottom: `1px solid ${errEdge}`,
  borderLeft: `3px solid ${vars.color.err}`,
});

export const resultTitle = style({
  margin: 0,
  color: vars.color.ok,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  fontWeight: 600,
  lineHeight: '16px',
  letterSpacing: '0.04em',
});

export const resultTitleErr = style({
  margin: 0,
  color: vars.color.err,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  fontWeight: 600,
  lineHeight: '16px',
  letterSpacing: '0.04em',
});

export const resultBody = style({
  margin: '8px 0 0',
  color: vars.color.text,
  fontSize: vars.fontSize.body,
  lineHeight: '22px',
});

export const foldRow = style({
  display: 'flex',
  alignItems: 'center',
  boxSizing: 'border-box',
  height: '36px',
  gap: vars.space.sm,
  padding: '0 10px',
  border: `1px dashed ${vars.color.borderStrong}`,
  borderRadius: vars.radius.chip,
});

export const foldButton = style({
  margin: 0,
  padding: 0,
  border: 'none',
  background: 'none',
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  cursor: 'pointer',
});

export const foldSummary = style({
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const convEnd = style({
  margin: '8px 0 0 26px',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const convBanner = style({
  margin: '8px 0 0 26px',
  padding: '12px 14px',
  borderRadius: vars.radius.chip,
  borderTop: `1px solid ${vars.color.warn}`,
  borderRight: `1px solid ${vars.color.warn}`,
  borderBottom: `1px solid ${vars.color.warn}`,
  borderLeft: `3px solid ${vars.color.warn}`,
  background: vars.color.warnSoft,
  color: vars.color.warn,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  selectors: {
    '&[data-variant="err"]': {
      borderTopColor: vars.color.err,
      borderRightColor: vars.color.err,
      borderBottomColor: vars.color.err,
      borderLeftColor: vars.color.err,
      background: vars.color.errSoft,
      color: vars.color.err,
    },
  },
});

export const bannerTitle = style({
  margin: 0,
  fontWeight: 600,
  letterSpacing: '0.04em',
});

export const bannerGrid = style({
  display: 'grid',
  gridTemplateColumns: '120px minmax(0, 1fr)',
  gap: '6px 12px',
  marginTop: '10px',
});

export const bannerKey = style({
  color: vars.color.muted,
  fontSize: vars.fontSize.micro,
  fontWeight: 500,
  letterSpacing: '0.08em',
});

export const bannerNext = style({
  color: vars.color.accentText,
});

export const emptyMark = style({
  display: 'grid',
  placeItems: 'center',
  width: '48px',
  height: '48px',
  borderRadius: vars.radius.table,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.panel,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '20px',
});

export const emptyPanel = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: vars.space.sm,
  padding: '28px 24px',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
  background: vars.color.panel,
  textAlign: 'center',
});

export const emptyTitle = style({
  margin: 0,
  color: vars.color.text,
  fontSize: vars.fontSize.section,
  fontWeight: 600,
});

export const emptyWhy = style({
  margin: 0,
  color: vars.color.text2,
  fontSize: vars.fontSize.body,
  lineHeight: '22px',
});

export const emptyPrompt = style({
  margin: 0,
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const emptyLink = style({
  margin: 0,
  padding: 0,
  border: 'none',
  background: 'none',
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  cursor: 'pointer',
});

export const errorLine = style({
  margin: 0,
  color: vars.color.err,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  lineHeight: '16px',
  whiteSpace: 'pre-wrap',
});

export const shotPad = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '14px',
  padding: '16px 20px 18px',
});

export const stripPad = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.md,
  padding: '16px 20px 20px',
});

export const stripLine = style({
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const stripShot = style({
  gap: vars.space.sm,
});

export const shotFilters = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: vars.space.md,
});

export const shotOrder = style({
  marginLeft: 'auto',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const stripGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
  gap: vars.space.md,
});

export const shotGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
  gap: vars.space.lg,
});

export const slotGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
  gap: vars.space.md,
  '@media': {
    '(max-width: 720px)': { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' },
  },
});

export const trailRow = style({
  display: 'grid',
  gridTemplateColumns: '1fr 20px 1fr 20px 1fr',
  gridTemplateRows: 'auto auto auto',
  columnGap: vars.space.xxs,
  rowGap: vars.space.xxs,
});

export const shotArrow = style({
  gridRow: '1',
  alignSelf: 'center',
  justifySelf: 'center',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.body,
});

export const rowArrow = style({
  display: 'grid',
  gridTemplateColumns: '1fr 20px 1fr 20px 1fr',
  columnGap: vars.space.xxs,
  height: '18px',
  margin: '8px 0',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
});

export const shotButton = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.xxs,
  minWidth: 0,
  margin: 0,
  padding: 0,
  border: 'none',
  background: 'none',
  color: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
});

export const shotCell = style({
  display: 'grid',
  gridTemplateRows: 'subgrid',
  gridRow: 'span 3',
  alignContent: 'start',
});

export const shotFrame = style({
  position: 'relative',
  display: 'block',
  aspectRatio: '16 / 9',
  overflow: 'hidden',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.control,
  background: vars.color.panel2,
});

export const seqBadge = style({
  position: 'absolute',
  top: '8px',
  left: '8px',
  display: 'grid',
  placeItems: 'center',
  height: '20px',
  minWidth: '26px',
  padding: '0 6px',
  borderRadius: vars.radius.sm,
  background: vars.color.bg,
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
});

export const shotImg = style({
  display: 'block',
  width: '100%',
  height: '100%',
  objectFit: 'cover',
});

export const shotName = style({
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const shotCaption = style({
  display: 'flex',
  minWidth: 0,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  whiteSpace: 'nowrap',
});

export const shotMeta = style({
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
});

export const stripFoot = style({
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const viewAll = style({
  margin: 0,
  padding: 0,
  border: 'none',
  background: 'none',
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  fontWeight: 500,
  cursor: 'pointer',
});

export const liveLine = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: vars.space.sm,
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const liveWord = style({
  color: vars.color.accentText,
  fontWeight: 600,
});

export const liveRest = style({
  color: vars.color.muted,
});

export const pendingBox = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: vars.space.xs,
  aspectRatio: '16 / 9',
  border: `1px dashed ${vars.color.borderStrong}`,
  borderRadius: vars.radius.control,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  textAlign: 'center',
  selectors: {
    '&[data-state="live"]': {
      color: vars.color.accentText,
      borderColor: vars.color.accentBorder,
    },
  },
});

export const pendingRing = style({
  width: '28px',
  height: '28px',
  borderRadius: vars.radius.badge,
  border: `2px solid ${vars.color.accentBorder}`,
});

export const warnTitle = style({
  color: vars.color.warn,
  selectors: {
    '&[data-variant="attention"]': { color: vars.color.err },
  },
});

export const emptyPath = style({
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const partialBanner = style({
  padding: '12px 14px',
  borderLeft: `3px solid ${vars.color.warn}`,
  background: vars.color.warnSoft,
  selectors: {
    '&[data-variant="attention"]': {
      borderLeftColor: vars.color.err,
      background: vars.color.errSoft,
    },
  },
});

export const viewerBackdrop = style({
  position: 'fixed',
  inset: 0,
  zIndex: 20,
  display: 'grid',
  placeItems: 'center',
  background: `color-mix(in srgb, ${vars.color.bg} 82%, transparent)`,
});

export const viewerPanel = style({
  display: 'flex',
  flexDirection: 'column',
  width: 'min(1200px, calc(100% - 48px))',
  maxHeight: 'calc(100% - 48px)',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.panel,
  background: vars.color.bg,
  overflow: 'auto',
});

export const viewerBar = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)',
  alignItems: 'center',
  gap: vars.space.lg,
  minHeight: '60px',
  padding: '0 24px',
  borderBottom: `1px solid ${vars.color.border}`,
  '@media': {
    '(max-width: 720px)': { gridTemplateColumns: 'minmax(0, 1fr)' },
  },
});

export const viewerTitle = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: vars.space.md,
  minWidth: 0,
});

export const viewerName = style({
  margin: 0,
  flex: 'none',
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.body,
  fontWeight: 500,
});

export const viewerSub = style({
  margin: 0,
  minWidth: 0,
  overflow: 'hidden',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  whiteSpace: 'nowrap',
  textOverflow: 'ellipsis',
});

export const zoomToggle = style({
  display: 'flex',
  justifySelf: 'center',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  overflow: 'hidden',
});

export const zoomButton = style({
  width: '62px',
  height: '30px',
  border: 'none',
  background: 'transparent',
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  cursor: 'pointer',
  selectors: {
    '&[aria-pressed="true"]': {
      background: vars.color.accentSoft,
      color: vars.color.accentText,
    },
  },
});

export const viewerNav = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'flex-end',
  gap: vars.space.sm,
});

export const navButton = style({
  height: '30px',
  padding: '0 12px',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  background: vars.color.panel,
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  cursor: 'pointer',
  selectors: {
    '&:disabled': { opacity: 0.4, cursor: 'default' },
  },
});

export const viewerClose = style({
  width: '30px',
  padding: 0,
});

export const viewerCount = style({
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const viewerStage = style({
  display: 'flex',
  alignItems: 'center',
  gap: vars.space.lg,
  padding: '20px 16px 8px',
  minWidth: 0,
});

export const viewerFrame = style({
  display: 'flex',
  flex: '1',
  alignItems: 'center',
  justifyContent: 'center',
  minWidth: 0,
  minHeight: '240px',
  maxHeight: 'min(670px, calc(100vh - 240px))',
  overflow: 'hidden',
  selectors: {
    '&[data-fit="actual"]': {
      alignItems: 'flex-start',
      justifyContent: 'flex-start',
      minHeight: 'min(670px, calc(100vh - 240px))',
      overflow: 'auto',
    },
  },
});

export const viewerImg = style({
  width: '100%',
  height: 'auto',
  maxHeight: 'min(670px, calc(100vh - 240px))',
  objectFit: 'contain',
});

export const viewerActual = style({
  margin: 'auto',
  flexShrink: 0,
  maxWidth: 'none',
  width: 'auto',
  height: 'auto',
});

export const viewerSide = style({
  flex: '0 0 32px',
  width: '32px',
  height: '40px',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  background: vars.color.panel,
  color: vars.color.text,
  fontSize: '18px',
  cursor: 'pointer',
  selectors: {
    '&:disabled': { opacity: 0.35, cursor: 'default' },
  },
});

export const viewerMeta = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
  gap: vars.space.md,
  padding: '16px 24px',
  borderTop: `1px solid ${vars.color.border}`,
  '@media': {
    '(max-width: 720px)': { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' },
  },
});

export const viewerKey = style({
  display: 'block',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  fontWeight: 500,
  letterSpacing: '0.08em',
});

export const viewerValue = style({
  display: 'block',
  marginTop: vars.space.xxs,
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
});

export const viewerHint = style({
  margin: 0,
  padding: '0 24px 16px',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const planHead = style({
  display: 'flex',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: vars.space.md,
  margin: '14px 16px 0',
});

export const planBanner = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.space.lg,
  margin: '14px 16px 0',
});

export const planTitles = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.xs,
  minWidth: '0',
});

export const planMeta = style({
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const planToggle = style({
  display: 'flex',
  flexShrink: 0,
  alignItems: 'center',
  height: '26px',
  padding: '2px',
  borderRadius: vars.radius.chip,
  background: vars.color.panel,
});

export const planToggleButton = style({
  margin: 0,
  padding: '0 12px',
  height: '22px',
  border: 'none',
  borderRadius: vars.radius.sm,
  background: 'transparent',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  cursor: 'pointer',
  selectors: {
    '&[aria-pressed="true"]': {
      background: vars.color.panel2,
      color: vars.color.text,
    },
  },
});

export const planYaml = style({
  position: 'relative',
  margin: '8px 16px 0',
});

export const planYamlLang = style({
  position: 'absolute',
  top: '8px',
  right: '14px',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
});

export const planYamlCode = style({
  margin: 0,
  padding: '14px 16px',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  whiteSpace: 'pre-wrap',
  color: vars.color.codeText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  lineHeight: '20px',
});

export const planYamlKey = style({ color: vars.color.violetText });

export const planYamlString = style({ color: vars.color.synString });

export const planYamlFence = style({ color: vars.color.muted });

export const planYamlLabel = style({
  margin: '12px 16px 0',
  color: vars.color.text,
  fontSize: '13px',
  lineHeight: '20px',
});

export const planPanel = style({
  margin: '12px 16px 0',
  overflow: 'hidden',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
  background: vars.color.bg,
});

export const planProse = style({
  margin: '8px 16px 14px',
  color: vars.color.text2,
  fontSize: vars.fontSize.body,
  lineHeight: '22px',
});

globalStyle(`${planProse} :is(h1, h2, h3)`, {
  margin: '16px 0 8px',
  color: vars.color.text,
  fontSize: '18px',
  lineHeight: '26px',
});

globalStyle(`${planProse} :is(p, ul, ol, blockquote)`, { margin: '8px 0' });

globalStyle(`${planProse} code`, {
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

globalStyle(`${planProse} :not(pre) > code`, {
  padding: '0 5px',
  borderRadius: '4px',
  background: vars.color.panel2,
  color: vars.color.codeText,
});

globalStyle(`${planProse} pre`, {
  margin: '8px 0',
  padding: '10px 12px',
  whiteSpace: 'pre-wrap',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  fontFamily: vars.font.mono,
});

globalStyle(`${planProse} table`, {
  borderCollapse: 'collapse',
  width: '100%',
});

globalStyle(`${planProse} :is(th, td)`, {
  border: `1px solid ${vars.color.border}`,
  padding: '4px 8px',
  textAlign: 'left',
});

globalStyle(`${planProse} a`, { color: vars.color.accentText });

export const planClip = style({
  position: 'relative',
  selectors: {
    '&[data-collapsed="true"]': {
      maxHeight: '605px',
      overflow: 'hidden',
    },
  },
});

export const planFade = style({
  position: 'absolute',
  right: 0,
  bottom: 0,
  left: 0,
  height: '64px',
  background: `linear-gradient(transparent, ${vars.color.bg})`,
  pointerEvents: 'none',
});

export const planExpand = style({
  display: 'block',
  width: '100%',
  margin: 0,
  height: '36px',
  padding: 0,
  border: 'none',
  background: vars.color.panel,
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  cursor: 'pointer',
});

export const planMismatch = style({
  margin: '14px 16px 0',
  padding: '12px 14px',
  borderRadius: vars.radius.chip,
  borderTop: `1px solid ${vars.color.warn}`,
  borderRight: `1px solid ${vars.color.warn}`,
  borderBottom: `1px solid ${vars.color.warn}`,
  borderLeft: `3px solid ${vars.color.warn}`,
  background: vars.color.warnSoft,
  color: vars.color.warn,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  lineHeight: '18px',
});

export const planMismatchTitle = style({
  fontWeight: 600,
  letterSpacing: '0.04em',
});

export const planEmpty = style({
  margin: '14px 16px',
  borderStyle: 'dashed',
  borderColor: vars.color.borderStrong,
});
