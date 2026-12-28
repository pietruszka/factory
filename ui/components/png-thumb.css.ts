import { style, styleVariants } from '@vanilla-extract/css';

import { vars } from '../theme.css';

export const tile = style({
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
  textDecoration: 'none',
});

export const opens = style({
  cursor: 'pointer',
});

/** A screenshot is 16:9. A mockup is 16:10 and shows the top of a long frame. */
export const shape = styleVariants({
  screenshot: { aspectRatio: '16 / 9' },
  mockup: { aspectRatio: '16 / 10', marginBottom: vars.space.sm },
});

export const frame = style({
  position: 'relative',
  display: 'block',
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

const image = {
  display: 'block',
  width: '100%',
  height: '100%',
  objectFit: 'cover',
} as const;

export const img = styleVariants({
  screenshot: image,
  mockup: { ...image, objectPosition: 'top' },
});

export const gap = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: vars.space.xs,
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

export const captionName = style({
  overflowWrap: 'anywhere',
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.mono,
});

export const captionMeta = style({
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
});
