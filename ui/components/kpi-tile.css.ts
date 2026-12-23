import { style } from '@vanilla-extract/css';

import { vars } from '../theme.css';
import { padding, radius, surface } from './panel.css';
import { microLabel } from './section-header.css';

export const listTile = style([surface, radius.card, padding.listTile, {
  width: 'max-content',
  minWidth: '178px',
  minHeight: '92px',
}]);

export const runTile = style([surface, radius.card, padding.runTile, {
  display: 'flex',
  flexDirection: 'column',
  gap: '2px',
  minHeight: '96px',
}]);

export const label = style([microLabel, { margin: 0 }]);

export const figure = style({
  margin: '4px 0 0',
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.metric,
  fontWeight: 600,
  lineHeight: 1.15,
});

export const listSub = style({
  margin: '2px 0 0',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  whiteSpace: 'nowrap',
});

export const runSub = style({
  margin: '2px 0 0',
  color: vars.color.muted,
  fontFamily: vars.font.mono,
  fontSize: vars.fontSize.sm,
  whiteSpace: 'nowrap',
});
