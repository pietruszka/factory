import { createVar, keyframes, style } from '@vanilla-extract/css';

import { vars } from './theme.css';

const fade = 'linear-gradient(to bottom, #000 0%, #000 55%, transparent 100%)';

// Registered (@property) so the browser interpolates each glow centre on its own path, with no layer edges.
const glowAX = createVar({ syntax: '<percentage>', inherits: false, initialValue: '23%' });
const glowAY = createVar({ syntax: '<length>', inherits: false, initialValue: '60px' });
const glowBX = createVar({ syntax: '<percentage>', inherits: false, initialValue: '84%' });
const glowBY = createVar({ syntax: '<length>', inherits: false, initialValue: '70px' });

const glowDrift = keyframes({
  '0%': { vars: { [glowAX]: '23%', [glowAY]: '60px', [glowBX]: '84%', [glowBY]: '70px' } },
  '33%': { vars: { [glowAX]: '38%', [glowAY]: '140px', [glowBX]: '70%', [glowBY]: '30px' } },
  '66%': { vars: { [glowAX]: '30%', [glowAY]: '20px', [glowBX]: '60%', [glowBY]: '160px' } },
  '100%': { vars: { [glowAX]: '14%', [glowAY]: '110px', [glowBX]: '78%', [glowBY]: '120px' } },
});

const layer = {
  content: '""',
  position: 'absolute' as const,
  top: 0,
  left: 0,
  right: 0,
  height: '760px',
  pointerEvents: 'none' as const,
  maskImage: fade,
  WebkitMaskImage: fade,
};

export const page = style({
  minHeight: '100vh',
  position: 'relative',
  overflow: 'clip',
  colorScheme: vars.scheme,
  fontFamily: vars.font.text,
  color: vars.color.text,
  background: vars.color.bg,
  '::before': {
    ...layer,
    zIndex: 1, // above the glow; the bar and main share 1 and paint later
    backgroundImage: [
      `linear-gradient(${vars.color.grid} 1px, transparent 1px)`,
      `linear-gradient(90deg, ${vars.color.grid} 1px, transparent 1px)`,
    ].join(', '),
    backgroundSize: '56px 56px, 56px 56px',
  },
  '::after': {
    ...layer,
    zIndex: 0,
    backgroundImage: [
      `radial-gradient(450px 320px at ${glowAX} ${glowAY}, ${vars.color.glowA}, transparent)`,
      `radial-gradient(450px 310px at ${glowBX} ${glowBY}, ${vars.color.glowB}, transparent)`,
    ].join(', '),
  },
  '@media': {
    '(prefers-reduced-motion: no-preference)': {
      '::after': {
        animation: `${glowDrift} 16s ease-in-out infinite alternate`,
      },
    },
  },
});

export const top = style({
  position: 'relative',
  zIndex: 1,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  height: '56px',
  padding: '0 32px',
  background: vars.color.bar,
  borderBottom: `1px solid ${vars.color.border}`,
});

export const brandBlock = style({
  display: 'flex',
  alignItems: 'center',
  gap: '12px',
});

export const logo = style({
  height: '28px',
});

export const wordmark = style({
  margin: 0,
  fontSize: '15px',
  fontWeight: 600,
  letterSpacing: '-0.02em',
});

export const product = style({
  margin: 0,
  padding: '2px 6px',
  borderRadius: vars.radius.chip,
  border: `1px solid ${vars.color.border}`,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '11px',
});

export const nav = style({
  display: 'flex',
  alignItems: 'center',
});

export const navLink = style({
  display: 'inline-flex',
  alignItems: 'center',
  height: '32px',
  padding: '0 12px',
  borderRadius: vars.radius.chip,
  background: vars.color.panel2,
  color: vars.color.text,
  fontSize: '14px',
  fontWeight: 400,
  textDecoration: 'none',
});

export const barTools = style({
  display: 'flex',
  alignItems: 'center',
  gap: '12px',
});

export const readOnly = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '8px',
  height: '32px',
  margin: 0,
  padding: '0 12px',
  borderRadius: vars.radius.badge,
  border: `1px solid ${vars.color.border}`,
  background: vars.color.panel,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: '12px',
  '::before': {
    content: '""',
    width: '6px',
    height: '6px',
    borderRadius: '50%',
    background: vars.color.ok,
  },
});

export const themeButton = style({
  display: 'grid',
  placeItems: 'center',
  width: '38px',
  height: '38px',
  padding: 0,
  borderRadius: '10px',
  border: `1px solid ${vars.color.border}`,
  background: vars.color.panel,
  color: vars.color.text2,
  cursor: 'pointer',
});

export const main = style({
  position: 'relative',
  zIndex: 1,
  padding: '36px 32px 48px',
});
