import { styleVariants } from '@vanilla-extract/css';

import { vars } from '../theme.css';

export const token = styleVariants({
  property: { color: vars.color.violetText },
  string: { color: vars.color.synString },
  atom: { color: vars.color.accentText },
  comment: { color: vars.color.synComment },
  punctuation: { color: vars.color.codeText },
  fence: { color: vars.color.muted },
});
