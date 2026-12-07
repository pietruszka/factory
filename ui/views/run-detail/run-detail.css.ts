import { style } from '@vanilla-extract/css';

import { vars } from '../../theme.css';

const sheen = `linear-gradient(to bottom, ${vars.color.sheen}, transparent 40%)`;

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
  borderBottom: `1px solid ${vars.color.border}`,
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
  boxShadow: `inset 0 -2px 0 ${vars.color.accent}`,
});

export const count = style({
  display: 'inline-flex',
  alignItems: 'center',
  height: '18px',
  padding: '0 6px',
  borderRadius: vars.radius.badge,
  background: vars.color.panel2,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '11px',
});

export const later = style({
  display: 'inline-flex',
  alignItems: 'center',
  height: '18px',
  padding: '0 6px',
  borderRadius: vars.radius.badge,
  border: `1px dashed ${vars.color.borderStrong}`,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '10.5px',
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

export const total = style({
  fontWeight: 600,
});

export const chooser = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '8px',
  margin: 0,
  padding: 0,
  listStyle: 'none',
});

export const chooserLink = style({
  display: 'block',
  padding: '12px 14px',
  color: 'inherit',
  textDecoration: 'none',
  background: vars.color.panel,
  border: `1px solid ${vars.color.border}`,
  borderRadius: vars.radius.card,
  fontFamily: vars.font.mono,
});

export const timeline = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '8px',
});

export const timelineMeta = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: '8px 16px',
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '12px',
});

export const plot = style({
  position: 'relative',
});

export const lanes = style({
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
});

export const lane = style({
  display: 'grid',
  gridTemplateColumns: '120px 1fr',
  alignItems: 'center',
  gap: '8px',
  minHeight: '28px',
  color: vars.color.text2,
  fontFamily: vars.font.mono,
  fontSize: '12px',
});

export const track = style({
  position: 'relative',
  height: '22px',
});

export const bar = style({
  position: 'absolute',
  top: '2px',
  height: '18px',
  overflow: 'hidden',
  borderRadius: vars.radius.chip,
  fontSize: '11px',
  selectors: {
    '&[data-state="done"]': { background: vars.color.accentSoft, color: vars.color.accentText },
    '&[data-state="running"]': { background: vars.color.accentSoft, color: vars.color.accentText },
    '&[data-state="failed"]': { background: vars.color.errSoft, color: vars.color.err },
  },
});

export const marker = style({
  position: 'absolute',
  top: 0,
  color: vars.color.muted,
  whiteSpace: 'nowrap',
  selectors: {
    '&[data-tone="failed"]': { color: vars.color.err },
  },
});

export const contextLine = style({
  display: 'block',
  height: '2px',
  background: vars.color.accent,
});

export const band = style({
  position: 'absolute',
  top: 0,
  bottom: 0,
  zIndex: 1,
  width: '12%',
  color: vars.color.violetText,
  background: vars.color.violetSoft,
  border: `1px dashed ${vars.color.violetBorder}`,
  fontFamily: vars.font.mono,
  fontSize: '12px',
});

export const note = style({
  margin: 0,
  color: vars.color.violetText,
  fontFamily: vars.font.mono,
  fontSize: '12px',
});
