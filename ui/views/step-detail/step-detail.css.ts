import { createVar, globalStyle, keyframes, style } from '@vanilla-extract/css';

import { microLabel } from '../../components/section-header.css';
import { textButton } from '../../components/text-button.css';
import { vars } from '../../theme.css';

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
  selectors: {
    '&[data-variant="accent"]': { borderColor: vars.color.accentBorder, background: vars.color.accentSoft, color: vars.color.accentText },
  },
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
  alignItems: 'center',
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
    '&[aria-current="page"], &[aria-pressed="true"]': {
      borderColor: vars.color.accentBorder,
      background: vars.color.accentSoft,
      color: vars.color.accentText,
    },
    '&[data-variant="amber"]': { borderColor: 'color-mix(in srgb, currentColor 40%, transparent)', background: vars.color.warnSoft, color: vars.color.warn },
    '&[data-variant="attention"]': { borderColor: 'color-mix(in srgb, currentColor 40%, transparent)', background: vars.color.errSoft, color: vars.color.err },
  },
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

export const kicker = style([microLabel, {
  margin: '14px 16px 0',
}]);

export const kickerInline = style([microLabel, {
  margin: 0,
}]);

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
  padding: '10px 14px',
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
  border: '1px solid transparent',
  borderRadius: vars.radius.badge,
  selectors: {
    '&[data-severity="blocking"]': { color: vars.color.err, background: vars.color.errSoft, borderColor: 'color-mix(in srgb, currentColor 40%, transparent)' },
    '&[data-severity="minor"]': { color: vars.color.muted, background: vars.color.panel, borderColor: vars.color.borderStrong },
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

export const reviewRow = style([labelRow, {
  columnGap: 0,
}]);

export const cardRow = style({
  display: 'grid',
  gridTemplateColumns: '132px minmax(0, 1fr)',
  alignItems: 'baseline',
});

export const reviewPurpose = style({
  marginLeft: '14px',
});

export const planRule = style({
  height: '1px',
  margin: '4px 18px',
  background: vars.color.border,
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

export const liveDot = style({
  display: 'inline-block',
  width: '8px',
  height: '8px',
  marginRight: vars.space.sm,
  borderRadius: vars.radius.badge,
  background: vars.color.accent,
  verticalAlign: 'middle',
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
  alignItems: 'baseline',
  flexWrap: 'wrap',
  gap: vars.space.md,
});

export const reviewVerdict = style({
  margin: 0,
  color: vars.color.warn,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.summary,
  fontWeight: 500,
  lineHeight: '29px',
});

export const reviewCount = style({
  margin: 0,
  color: vars.color.text2,
  fontSize: vars.fontSize.body,
  fontWeight: 400,
  lineHeight: '22px',
});

export const reviewScope = style({
  margin: '8px 18px 0',
  color: vars.color.muted,
  fontSize: vars.fontSize.body,
  lineHeight: '22px',
});

export const findingsHead = style({
  display: 'flex',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: vars.space.md,
  margin: '14px 18px 0',
});

export const findingsNote = style({
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const findingsWrap = style({
  margin: '8px 0 0',
  overflow: 'auto',
});

export const findingsTable = style({
  tableLayout: 'fixed',
});

export const findingSeverityCol = style({
  width: '110px',
});

export const findingFileCol = style({
  width: '264px',
});

export const findingText = style({
  color: vars.color.text2,
  fontFamily: vars.font.text,
  fontSize: '13px',
});

export const findingPlace = style({
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const reviewGap = style({
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const reviewApproved = style({
  display: 'flex',
  alignItems: 'center',
  gap: '14px',
  minHeight: '24px',
  padding: '16px 18px 0',
});

export const reviewEmpty = style({
  margin: '16px 18px',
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
  selectors: {
    '&[data-variant="neutral"]': { borderColor: 'transparent', borderRadius: vars.radius.badge, background: vars.color.panel2, color: vars.color.text2 },
  },
});

export const tabMeta = style({
  marginLeft: 'auto',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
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
  selectors: {
    [`${textButton}&`]: { margin: '0 0 0 auto' },
  },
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
  lineHeight: '16px',
  selectors: {
    [`${textButton}&`]: { margin: '0 0 0 auto' },
  },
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

export const emptyPrompt = style({
  margin: 0,
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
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

export const shotCell = style({
  gridTemplateRows: 'subgrid',
  gridRow: 'span 3',
  alignContent: 'start',
  // `&&` wins over the tile of `PngThumb`, whichever stylesheet loads first.
  selectors: { '&&': { display: 'grid' } },
});

/** Mockup PNGs in three columns. */
export const mockupGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
  gap: '42px 21px',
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
  fontWeight: 500,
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

export const planYamlLabel = style({
  margin: '12px 16px 0',
  color: vars.color.text,
  fontSize: '13px',
  lineHeight: '20px',
});

export const planPanel = style({
  margin: '12px 16px 0',
  overflow: 'hidden',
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

export const filterHead = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: vars.space.md,
  margin: 0,
  padding: '21px 17px 22px',
  fontSize: vars.fontSize.body,
});

export const filterSummary = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '10px',
  margin: 0,
});

export const filterCount = style({
  display: 'inline-flex',
  gap: '10px',
});

export const filterSep = style({ color: vars.color.muted });

export const filterTone = style({
  selectors: {
    '&[data-decision="keep"]': { color: vars.color.ok },
    '&[data-decision="low_confidence"]': { color: vars.color.warn },
    '&[data-decision="drop"]': { color: vars.color.muted },
  },
});

export const filterLinks = style({
  display: 'flex',
  gap: '22px',
  margin: 0,
});

globalStyle(`${filterLinks} a`, { textDecoration: 'none' });

export const filterCards = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.md,
  margin: '0 17px 5px',
  padding: '17px 0 0',
  borderTop: `1px solid ${vars.color.border}`,
  listStyle: 'none',
});

export const filterTags = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '10px',
});

export const filterChip = style({
  padding: '0 10px',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  background: vars.color.codeBg,
  color: vars.color.codeText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  lineHeight: '24px',
});

export const filterText = style({
  margin: '17px 0 0',
  color: vars.color.text2,
  fontSize: '13px',
  lineHeight: '22px',
  overflowWrap: 'anywhere',
  selectors: {
    '&[data-decision="drop"]': { color: vars.color.muted, textDecoration: 'line-through' },
  },
});

export const filterReason = style({
  display: 'grid',
  gridTemplateColumns: '68px minmax(0, 1fr)',
  alignItems: 'baseline',
  margin: 0,
  color: vars.color.muted,
  fontSize: vars.fontSize.body,
  lineHeight: '20px',
});

export const filterReasonKey = style({
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  fontWeight: 500,
  letterSpacing: '1px',
});

export const why = style({
  display: 'grid',
  gridTemplateColumns: '88px minmax(0, 1fr)',
  alignItems: 'baseline',
  margin: 0,
  padding: '13px 16px 13px 13px',
  border: `1px solid ${vars.color.borderStrong}`,
  borderLeft: `3px solid ${vars.color.warn}`,
  borderRadius: vars.radius.table,
  background: vars.color.warnSoft,
  color: vars.color.text2,
  fontSize: vars.fontSize.body,
  lineHeight: '22px',
});

export const whyKey = style({
  color: vars.color.warn,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  fontWeight: 500,
  letterSpacing: '1px',
});

/** The first row of a flow C Outputs card: what was stored, and the way to the Refinement tab. */
export const refineHead = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: vars.space.md,
  margin: '0 17px',
  padding: '17px 0 14px',
  borderBottom: `1px solid ${vars.color.border}`,
  fontSize: vars.fontSize.body,
});

export const grillCheck = style({
  margin: '15px 17px 0',
});

export const grillRow = style({
  display: 'grid',
  gridTemplateColumns: '92px minmax(0, 1fr)',
  alignItems: 'baseline',
  margin: '8px 0 0',
});

export const groupBox = style({
  margin: '24px 17px 0',
  selectors: {
    '&:last-child': { marginBottom: '5px' },
  },
});

export const grillList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '10px',
  margin: '12px 0 0',
  padding: 0,
  listStyle: 'none',
});

export const grillBody = style({
  display: 'flex',
  gap: '10px',
});

export const grillKey = style({
  display: 'flex',
  flex: 'none',
  alignItems: 'center',
  gap: '10px',
  height: '24px',
  minWidth: '16px',
});

export const grillNumber = style({
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.body,
});

export const grillTitle = style({
  color: vars.color.text2,
  fontSize: '13px',
  lineHeight: '24px',
});

export const grillLine = style({
  margin: '0 0 4px',
  color: vars.color.muted,
  fontSize: vars.fontSize.body,
  lineHeight: '20px',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
});

globalStyle(`${grillCheck} > p:first-child, ${grillBody} p`, { marginTop: 0, marginBottom: 0 });
globalStyle(`${grillBody} p + p + p`, { marginTop: '6px' });

export const mockupCard = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.sm,
  marginTop: '12px',
});

export const mockupStrip = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.md,
  marginTop: vars.space.md,
});

export const mockupPad = style({
  padding: '19px 19px 18px',
});

globalStyle(`${mockupCard} p`, { marginTop: 0, marginBottom: 0 });
globalStyle(`${cardRow} p + p`, { marginTop: '6px' });

/** Edge colour of an explorer block in state `amber` or `attention`. */
const soft = (color: string, percent: number) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;
const toneText = {
  '&[data-variant="accent"]': { color: vars.color.accentText },
  '&[data-variant="ok"]': { color: vars.color.ok },
  '&[data-variant="amber"]': { color: vars.color.warn },
  '&[data-variant="attention"]': { color: vars.color.err },
};

export const exploreMain = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '14px',
  minWidth: 0,
});

/** The tab bar sits closer to the box above it than the cards do. */
export const exploreTabs = style({ marginTop: '-8px' });

/** A heading over its card. */
export const explorePlain = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '8px',
});

globalStyle(`${explorePlain} + ${explorePlain}`, { marginTop: '8px' });

export const stateBanner = style({
  padding: '13px 16px 14px 14px',
  border: `1px solid ${soft(vars.color.muted, 36)}`,
  borderLeft: `4px solid ${vars.color.muted}`,
  borderRadius: vars.radius.table,
  background: soft(vars.color.muted, 11),
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  selectors: {
    '&[data-variant="amber"]': { borderColor: soft(vars.color.warn, 36), borderLeftColor: vars.color.warn, background: vars.color.warnSoft, color: vars.color.warn },
    '&[data-variant="attention"]': { borderColor: soft(vars.color.err, 36), borderLeftColor: vars.color.err, background: vars.color.errSoft, color: vars.color.err },
  },
});

export const bannerLine = style({
  margin: '1px 0 0',
  color: vars.color.text,
  fontFamily: vars.font.text,
  fontSize: '13px',
  lineHeight: '20px',
  overflowWrap: 'anywhere',
});

globalStyle(`${stateBanner} > ${bannerTitle}`, { marginBottom: '6px', lineHeight: '15px' });

export const bannerCommand = style({
  display: 'inline-block',
  margin: '7px 10px 0 0',
  padding: '5px 10px',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  background: vars.color.codeBg,
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const usageGrid = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
  gap: vars.space.md,
});

export const usageHead = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  minHeight: '15px',
});

// The LIMIT HIT badge is taller than the label and must not move the figure.
globalStyle(`${usageHead} > *`, { margin: '-2px 0' });

export const kpiLimit = style({
  color: vars.color.muted,
  fontSize: vars.fontSize.sm,
  fontWeight: 400,
});

export const usageBar = style({
  height: '6px',
  overflow: 'hidden',
  borderRadius: vars.radius.badge,
  background: vars.color.border,
  color: vars.color.accent,
  selectors: { '&[data-variant="amber"]': toneText['&[data-variant="amber"]'], '&[data-variant="attention"]': toneText['&[data-variant="attention"]'] },
});

globalStyle(`${usageBar} > span`, { display: 'block', height: '100%', borderRadius: vars.radius.badge, background: 'currentColor' });

export const recordingCard = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '14px',
  padding: '15px 17px',
});

globalStyle(`${recordingCard} > ${attempts} > button`, { cursor: 'pointer' });
globalStyle(`${recordingCard} > ${attempts} > ${note}`, { marginLeft: 'auto' });

export const playerBox = style({
  overflow: 'hidden',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.control,
});

export const playerStage = style({ position: 'relative', background: vars.color.codeBg });

globalStyle(`${playerStage} video`, { display: 'block', width: '100%', maxHeight: '70vh', cursor: 'pointer' });

/** Over the page in the video, whose colours are not ours, so it is dark in both themes. */
const overVideo = { background: '#08090DD1', color: '#EDEFF4' };

const overlay = style({
  position: 'absolute',
  padding: '0 14px',
  borderRadius: vars.radius.badge,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  lineHeight: '24px',
  pointerEvents: 'none',
  maxWidth: 'calc(100% - 28px)',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  ...overVideo,
});

export const roundOverlay = style([overlay, { top: '12px', right: '14px' }]);
export const actionOverlay = style([overlay, { bottom: '12px', left: '14px' }]);

export const bigPlay = style({
  position: 'absolute',
  inset: 0,
  display: 'grid',
  placeItems: 'center',
  width: '68px',
  height: '68px',
  margin: 'auto',
  border: '1px solid #FFFFFF40',
  borderRadius: '50%',
  pointerEvents: 'none',
  ...overVideo,
});

globalStyle(`${bigPlay} svg`, { width: '32px', height: '32px', marginLeft: '4px' });

export const playerBar = style({
  display: 'flex',
  alignItems: 'center',
  gap: '14px',
  height: '52px',
  padding: '0 14px',
  background: vars.color.codeBg,
});

export const playButton = style({
  display: 'grid',
  placeItems: 'center',
  width: '32px',
  height: '32px',
  flexShrink: 0,
  padding: 0,
  border: `1px solid ${vars.color.accentBorder}`,
  borderRadius: '50%',
  background: vars.color.accentSoft,
  color: vars.color.accentText,
  cursor: 'pointer',
});

export const playerTime = style({
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  whiteSpace: 'nowrap',
});

export const playerScrub = style({ position: 'relative', flex: 1, minWidth: 0, height: '14px' });

/** `--at` is a share of the length. The knob is 14px wide, so its centre stays 7px from each end. */
const knobAt = 'calc(7px + var(--at) * (100% - 14px))';

export const playerMark = style({
  position: 'absolute',
  top: '1px',
  left: knobAt,
  width: '2px',
  height: '12px',
  marginLeft: '-1px',
  background: vars.color.muted,
});

/** Moves from the left edge to the right edge of its own box along the timeline, so it never leaves the player. */
export const playerTip = style({
  position: 'absolute',
  bottom: '20px',
  left: knobAt,
  zIndex: 1,
  width: 'max-content',
  maxWidth: '100%',
  padding: '0 10px',
  overflow: 'hidden',
  borderRadius: vars.radius.chip,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  lineHeight: '24px',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  transform: 'translateX(calc(var(--at) * -100%))',
  pointerEvents: 'none',
  ...overVideo,
});

const knob = {
  width: '14px',
  height: '14px',
  boxSizing: 'border-box',
  border: `2px solid ${vars.color.accent}`,
  borderRadius: '50%',
  background: vars.color.text,
} as const;

export const playerRange = style({
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '14px',
  margin: 0,
  appearance: 'none',
  background: `linear-gradient(to right, ${vars.color.accent} ${knobAt}, ${vars.color.borderStrong} ${knobAt}) center / 100% 6px no-repeat`,
  borderRadius: vars.radius.badge,
  cursor: 'pointer',
  '::-webkit-slider-thumb': { ...knob, appearance: 'none' },
  '::-moz-range-thumb': knob,
});

export const speedButton = style({
  width: '44px',
  height: '26px',
  flexShrink: 0,
  padding: 0,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  background: vars.color.panel,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  cursor: 'pointer',
});

export const groupHead = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: '2px 12px',
  marginBottom: '10px',
  selectors: { '&[data-look="ruled"]': { marginBottom: '4px', paddingBottom: '9px', borderBottom: `1px solid ${vars.color.border}` } },
});

export const groupTitle = style({
  margin: 0,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  fontWeight: 700,
  letterSpacing: '0.06em',
  selectors: toneText,
});

export const criterionCards = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '18px',
  padding: '15px 17px 22px',
});

globalStyle(`${criterionCards} ul`, { display: 'flex', flexDirection: 'column', gap: '10px', margin: 0, padding: 0, listStyle: 'none' });

export const criterionItem = style({});

export const criterionCard = style({
  minHeight: '84px',
  padding: '11px 15px',
  backgroundImage: 'none',
  selectors: {
    [`${criterionItem}[data-state="open"] &`]: { borderStyle: 'dashed', backgroundColor: 'transparent', color: vars.color.muted },
    [`${criterionItem}[data-variant="amber"] &`]: { borderColor: soft(vars.color.warn, 30) },
    [`${criterionItem}[data-variant="attention"] &`]: { borderColor: soft(vars.color.err, 30) },
  },
});

export const criterionHead = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '6px 8px',
  margin: 0,
  fontSize: vars.fontSize.body,
  overflowWrap: 'anywhere',
});

export const acChip = style({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minWidth: '52px',
  height: '22px',
  padding: '0 9px',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  background: vars.color.codeBg,
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

globalStyle(`${criterionItem}[data-state="open"] ${acChip}`, { color: vars.color.muted });

export const openPill = style({
  display: 'inline-flex',
  alignItems: 'center',
  height: '22px',
  padding: '0 9px',
  border: `1px dashed ${soft(vars.color.muted, 40)}`,
  borderRadius: vars.radius.badge,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  selectors: {
    '&[data-variant="amber"]': { borderColor: soft(vars.color.warn, 40), background: soft(vars.color.warn, 7) },
    '&[data-variant="attention"]': { borderColor: soft(vars.color.err, 40), background: soft(vars.color.err, 7) },
  },
});

export const criterionText = style({ marginLeft: vars.space.xxs });

export const criterionRaw = style({
  marginLeft: 'auto',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
});

export const criterionNote = style({
  display: 'grid',
  gridTemplateColumns: '48px minmax(0, 1fr)',
  alignItems: 'baseline',
  margin: '10px 0 0',
  color: vars.color.text2,
  fontSize: '13px',
  lineHeight: '18px',
  overflowWrap: 'anywhere',
});

globalStyle(`${criterionItem}[data-state="open"] ${criterionNote}`, { color: vars.color.muted });

export const noteKey = style([microLabel, { fontFamily: vars.font.mono, fontSize: vars.fontSize.micro }]);

export const emptyBox = style({ padding: '21px 19px 22px', backgroundImage: 'none' });

export const emptyBoxTitle = style({ margin: '-3px 0 9px', color: vars.color.text2, fontSize: vars.fontSize.body });

export const attemptGroups = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.lg,
  padding: '17px 17px 20px',
});

export const roundBlock = style({ margin: '0 -6px' });

export const checkTitle = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: '14px',
  margin: 0,
  padding: '12px 7px 4px 9px',
  color: vars.color.text,
  fontSize: vars.fontSize.sm,
  fontWeight: 600,
});

// A round of one line after a titled group is not part of that group.
globalStyle(`${roundBlock}:has(${checkTitle}) + ${roundBlock}`, { marginTop: '8px' });

export const actionRow = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: '14px',
  width: '100%',
  minHeight: '27px',
  margin: 0,
  padding: '2px 7px 2px 9px',
  border: 'none',
  background: 'none',
  color: vars.color.text,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  textAlign: 'left',
  selectors: {
    '&[aria-current="true"]': { borderRadius: vars.radius.sm, background: vars.color.accentSoft, boxShadow: `inset 3px 0 0 ${vars.color.accent}` },
  },
});

globalStyle(`button${actionRow}`, { cursor: 'pointer' });
globalStyle(`${actionRow}[data-look="plain"] > :first-child`, { width: '66px' });

export const roundName = style({ width: '60px', flexShrink: 0, color: vars.color.muted, fontFamily: vars.font.mono, fontSize: vars.fontSize.sm, fontWeight: 400, whiteSpace: 'nowrap' });

export const timeChip = style({
  minWidth: '68px',
  flexShrink: 0,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.sm,
  background: vars.color.codeBg,
  color: vars.color.text2,
  fontSize: vars.fontSize.micro,
  lineHeight: '20px',
  textAlign: 'center',
  selectors: {
    '&[data-state="playing"]': { borderColor: vars.color.accentBorder, background: vars.color.accentSoft, color: vars.color.accentText },
  },
});

export const actionName = style({ flex: 1, minWidth: 0, overflowWrap: 'anywhere' });

export const playingLabel = style({ flexShrink: 0, color: vars.color.accentText, fontSize: vars.fontSize.micro });

export const actionResult = style({ maxWidth: '45%', fontSize: vars.fontSize.sm, textAlign: 'right', overflowWrap: 'anywhere', selectors: toneText });

export const exploreFiles = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.sm,
  margin: 0,
  padding: '13px 17px 17px',
  listStyle: 'none',
});

globalStyle(`${recordingCard} > ${exploreFiles}`, { padding: 0 });

export const exploreFile = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 252px) minmax(0, 1fr) auto',
  alignItems: 'center',
  gap: '14px',
  minHeight: '36px',
  padding: '0 13px',
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.chip,
  background: vars.color.codeBg,
  selectors: { '&[data-state="open"]': { borderStyle: 'dashed', background: 'transparent' } },
});

export const exploreFileName = style({ color: vars.color.accentText, fontFamily: vars.font.mono, fontSize: vars.fontSize.sm, overflowWrap: 'anywhere' });

export const exploreAbout = style({ color: vars.color.muted, fontSize: vars.fontSize.sm });

export const exploreFileSize = style({ color: vars.color.muted, fontFamily: vars.font.mono, fontSize: vars.fontSize.sm });

export const roundPrompt = style({ padding: '10px 0' });

globalStyle(`${roundPrompt} > pre`, { maxHeight: '320px' });

export const railLink = style({ color: vars.color.accentText, overflowWrap: 'anywhere' });

export const criterionVerdictCol = style({ width: '120px' });

export const promptBox = style({ minWidth: 0 });

export const promptSummary = style({
  marginBottom: '12px',
  color: vars.color.text,
  fontSize: vars.fontSize.section,
  fontWeight: 600,
  cursor: 'pointer',
});
