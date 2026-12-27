import { style } from '@vanilla-extract/css';

import { vars } from '../theme.css';
import { microLabel } from './section-header.css';

export const viewerInline = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: '10px',
  minHeight: '38px',
});

export const viewerStacked = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: vars.space.lg,
  margin: '14px 16px 0',
});

export const viewerTitles = style({
  display: 'flex',
  flexDirection: 'column',
  gap: vars.space.xs,
  minWidth: '0',
});

export const viewerKicker = style([microLabel, {
  margin: 0,
}]);

export const viewerTitle = style({
  margin: 0,
  fontSize: vars.fontSize.section,
  fontWeight: 600,
});

export const viewerMeta = style({
  margin: 0,
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
});

export const viewerNote = style({
  marginLeft: 'auto',
  marginRight: '10px',
});
