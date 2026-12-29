import { globalStyle, keyframes, style } from '@vanilla-extract/css';

import { vars } from '../theme.css';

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

export const errorLine = style({
  margin: 0,
  color: vars.color.err,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
  lineHeight: '16px',
  whiteSpace: 'pre-wrap',
});

export const loadingView = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: vars.space.xxl,
  minHeight: 'calc(100vh - 260px)',
});

export const conveyor = style({
  width: '708px',
  maxWidth: '100%',
});

export const loadingLine = style({
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.body,
});

// Gate Scan Handoff (FAC-266). The content is wiped in while the loading view is wiped out, with the plane on the edge.
const SWEEP = '480ms linear both';

const wipeIn = keyframes({ from: { clipPath: 'inset(0 100% 0 0)' }, to: { clipPath: 'inset(0 0 0 0)' } });
const wipeOut = keyframes({ from: { clipPath: 'inset(0 0 0 0)' }, to: { clipPath: 'inset(0 0 0 100%)' } });
const fadeIn = keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });
const fadeOut = keyframes({ from: { opacity: 1 }, to: { opacity: 0 } });
const travel = keyframes({ '0%': { left: '0%', opacity: 1 }, '99%': { left: '100%', opacity: 1 }, '100%': { left: '100%', opacity: 0 } });

/** Spans the content box of `main`, which is padded 36px by 32px. */
export const gate = style({
  position: 'absolute',
  top: 0,
  bottom: 0,
  left: '32px',
  right: '32px',
  pointerEvents: 'none',
});

export const scanLine = style({
  '::after': {
    content: '""',
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: '2px',
    background: vars.color.accent,
    boxShadow: `0 0 16px 4px ${vars.color.accentBorder}`,
    animation: `${travel} ${SWEEP}`,
  },
});

function onTransition(pseudo: 'old' | 'new', name: string, sweep: string, fade: string): void {
  globalStyle(`::view-transition-${pseudo}(.${name})`, {
    animation: `${sweep} ${SWEEP}`,
    '@media': { '(prefers-reduced-motion: reduce)': { animation: `${fade} 150ms linear both` } },
  });
}

onTransition('new', 'gate-in', wipeIn, fadeIn);
onTransition('old', 'gate-out', wipeOut, fadeOut);
// The plane animates itself, and the navbar in the root snapshot never moves.
globalStyle('::view-transition-group(.gate-line), ::view-transition-new(.gate-line), ::view-transition-new(root)', { animation: 'none' });
globalStyle('::view-transition-old(root)', { display: 'none' });
