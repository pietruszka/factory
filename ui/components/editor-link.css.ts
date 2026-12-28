import { style } from '@vanilla-extract/css';

import { textButton } from './text-button.css';

/** Keeps the font of the text it sits in. */
export const editorLink = style({
  selectors: {
    [`${textButton}&`]: { fontFamily: 'inherit', fontSize: 'inherit' },
  },
});
