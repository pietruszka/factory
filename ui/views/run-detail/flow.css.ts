import { globalStyle, style, styleVariants } from '@vanilla-extract/css';

import { microLabel } from '../../components/section-header.css';
import { vars } from '../../theme.css';

const soft = (color: string) => `color-mix(in srgb, ${color} 40%, transparent)`;

export const flowTab = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '18px',
  marginTop: vars.space.xl,
});

export const stopBox = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '10px 24px',
  padding: '12px 20px',
  borderRadius: vars.radius.table,
  border: `1px solid ${soft(vars.color.err)}`,
  background: vars.color.errSoft,
  color: vars.color.err,
  selectors: {
    '&[data-tone="amber"]': { borderColor: soft(vars.color.warn), background: vars.color.warnSoft, color: vars.color.warn },
  },
});

export const stopTitle = style({
  margin: 0,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  fontWeight: 700,
  textTransform: 'uppercase',
});

export const stopReason = style({
  margin: '6px 0 0',
  color: vars.color.text2,
  fontSize: '13px',
});

export const stopNext = style({
  maxWidth: '640px',
  margin: 0,
  padding: '8px 12px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${soft('currentColor')}`,
  background: vars.color.codeBg,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  lineHeight: 1.4,
  overflowWrap: 'anywhere',
});

export const panel = style({ padding: '16px 19px 15px' });

export const note = style({
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  selectors: {
    '&[data-tone="amber"]': { color: vars.color.warn },
    '&[data-tone="attention"]': { color: vars.color.err },
  },
});

export const legend = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '4px 18px',
  margin: '0 0 0 auto',
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
});

export const legendLoop = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: vars.space.xs,
  color: vars.color.warn,
  '::before': { content: '""', width: '22px', borderTop: '2px dashed currentColor' },
});

export const scroll = style({ marginTop: '18px', overflowX: 'auto' });

export const mapBox = style({ position: 'relative', minWidth: 'min-content' });

export const map = style({
  display: 'grid',
  gap: '24px',
  margin: 0,
  padding: 0,
  listStyle: 'none',
});

export const mark = styleVariants({
  done: { color: vars.color.ok },
  running: { color: vars.color.accentText },
  waiting: { color: vars.color.violetText },
  amber: { color: vars.color.warn },
  attention: { color: vars.color.err },
  idle: { color: vars.color.muted },
});

// `&&` wins over the border and background of `Panel`.
const box = (borderColor: string, color: string, percent: number) => ({
  selectors: { '&&': { borderColor, background: `color-mix(in srgb, ${color} ${percent}%, ${vars.color.codeBg})` } },
});

export const stageTone = styleVariants({
  done: box(soft(vars.color.ok), vars.color.ok, 5),
  running: box(vars.color.accent, vars.color.accent, 7),
  waiting: box(vars.color.violetBorder, vars.color.violetText, 7),
  amber: box(vars.color.warn, vars.color.warn, 5),
  attention: box(vars.color.err, vars.color.err, 5),
  idle: box(vars.color.border, vars.color.codeBg, 0),
});

export const card = styleVariants({
  done: box(soft(vars.color.ok), vars.color.codeBg, 0),
  running: box(vars.color.accent, vars.color.accent, 9),
  waiting: box(vars.color.violetBorder, vars.color.violetText, 9),
  amber: box(vars.color.warn, vars.color.warn, 6),
  attention: box(vars.color.err, vars.color.err, 6),
  idle: box(vars.color.border, vars.color.codeBg, 0),
});

export const stage = style({ padding: '11px' });

export const stageHead = style({
  display: 'grid',
  gridTemplateColumns: 'auto minmax(0, 1fr) auto',
  alignItems: 'center',
  gap: '6px 8px',
  paddingBottom: '6px',
  borderBottom: `1px solid ${vars.color.border}`,
});

export const stageNumber = style({
  padding: '2px 6px',
  borderRadius: vars.radius.sm,
  border: `1px solid ${soft('currentColor')}`,
  fontFamily: vars.font.mono,
  fontSize: '10px',
  fontWeight: 700,
});

export const stageTitle = style([microLabel, {
  margin: 0,
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontWeight: 700,
  letterSpacing: 0,
}]);

export const phaseLine = style({
  gridColumn: '1 / -1',
  margin: 0,
  overflow: 'hidden',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '10px',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

export const cards = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '32px',
  margin: '16px 0 0',
  padding: 0,
  listStyle: 'none',
});

export const cardLink = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.sm,
  minHeight: '100px',
  padding: '9px 9px 9px 11px',
  borderRadius: 'inherit',
  color: vars.color.text2,
  textDecoration: 'none',
  selectors: {
    'a&:hover': { background: vars.color.panel2 },
    '&[data-state="pending"], &[data-state="skipped"]': { color: vars.color.muted },
  },
});

export const cardTitle = style({
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'space-between',
  gap: vars.space.xs,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  fontWeight: 700,
  lineHeight: '19px',
  selectors: {
    '[data-state="done"] > &, [data-state="failed"] > &': { color: vars.color.text },
    '[data-state="running"] > &': { color: vars.color.accentText },
  },
});

export const cardBody = style({
  fontSize: vars.fontSize.micro,
  lineHeight: '16px',
  overflowWrap: 'anywhere',
});

export const cardFoot = style({
  marginTop: 'auto',
  fontFamily: vars.font.mono,
  fontSize: '10px',
});

export const arrowLayer = style({
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  pointerEvents: 'none',
});

export const arrow = styleVariants({
  done: { color: vars.color.ok },
  live: { color: vars.color.accent },
  loop: { color: vars.color.warn },
  stop: { color: vars.color.err },
  idle: { color: vars.color.borderStrong },
});

export const arrowChip = style({
  position: 'absolute',
  padding: '2px 5px',
  borderRadius: vars.radius.sm,
  border: `1px solid ${soft('currentColor')}`,
  background: vars.color.bg,
  fontFamily: vars.font.mono,
  fontSize: '10px',
  transform: 'translate(-50%, -50%)',
  whiteSpace: 'nowrap',
  pointerEvents: 'none',
});

export const routed = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) 396px',
  alignItems: 'start',
  gap: '20px',
  '@media': { 'screen and (max-width: 1080px)': { gridTemplateColumns: 'minmax(0, 1fr)' } },
});

export const rail = style({ display: 'flex', flexDirection: 'column', gap: '20px' });

export const ladder = style([map, { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '44px' }]);

export const checks = style([cards, { gap: '28px', margin: 0 }]);

export const fields = style({ margin: '12px 0 0', fontFamily: vars.font.mono, fontSize: vars.fontSize.sm });

export const field = style({
  display: 'flex',
  justifyContent: 'space-between',
  gap: vars.space.md,
  padding: '8px 0',
  borderTop: `1px solid ${vars.color.border}`,
  color: vars.color.muted,
});

export const fieldValue = style({
  margin: 0,
  color: vars.color.text,
  textAlign: 'right',
  overflowWrap: 'anywhere',
  selectors: { '&[data-tone="decided"]': { color: vars.color.err }, '&[data-tone="path"]': { color: vars.color.accentText } },
});

export const stopWords = style({ margin: '14px 0', color: vars.color.text2, fontSize: '13px', lineHeight: 1.4 });

export const foot = style({
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'space-between',
  gap: '4px 16px',
  marginTop: '14px',
  padding: '8px 13px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.border}`,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
});

export const partRow = style({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px', marginTop: '16px' });

export const partArrow = style({ color: vars.color.muted, fontFamily: vars.font.mono });

export const partTile = style({
  position: 'relative',
  flex: '1 1 200px',
  minWidth: 0,
  padding: '10px 13px',
  selectors: {
    '&&': { background: vars.color.codeBg },
    '&&:has([aria-pressed="true"])': { borderColor: vars.color.accent, background: `color-mix(in srgb, ${vars.color.accent} 7%, ${vars.color.codeBg})` },
    '&&:has(:disabled)': { borderStyle: 'dashed', color: vars.color.muted },
  },
});

export const partPick = style({
  display: 'block',
  width: '100%',
  padding: 0,
  border: 0,
  background: 'none',
  color: 'inherit',
  font: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
  // The whole tile is the target. The pull request link sits above it.
  '::after': { content: '""', position: 'absolute', inset: 0 },
  selectors: { '&:disabled': { cursor: 'default' } },
});

export const partTitle = style({ fontSize: '13px', fontWeight: 600 });

export const partFoot = style({
  display: 'flex',
  justifyContent: 'space-between',
  gap: vars.space.sm,
  marginTop: '6px',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
});

globalStyle(`${partFoot} a`, { position: 'relative', zIndex: 1 });

export const repeat = style({
  display: 'grid',
  gap: '24px',
  marginBottom: '8px',
});

/** Over the columns from Build to Review: only flow A has parts. */
export const repeatLine = style({
  gridColumn: '2 / 5',
  display: 'flex',
  alignItems: 'center',
  gap: '10px',
  color: vars.color.accentText,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.micro,
  whiteSpace: 'nowrap',
  '::before': { content: '""', flex: 1, height: '6px', border: '1px solid currentColor', borderWidth: '1px 0 0 1px', transform: 'translateY(3px)', opacity: 0.6 },
  '::after': { content: '""', flex: 1, height: '6px', border: '1px solid currentColor', borderWidth: '1px 1px 0 0', transform: 'translateY(3px)', opacity: 0.6 },
});
