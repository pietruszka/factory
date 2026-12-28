import type { CSSProperties, ReactNode } from 'react';

import { pixelSize } from '../format';
import { captionMeta, captionName, frame, gap, img, opens, seqBadge, shape, tile } from './png-thumb.css';

type Shape = keyof typeof shape;

/** A saved PNG. With `onOpen` it opens in the page, without it in a new browser tab. `children` is the caption. */
export function PngThumb({ file, url, shape: kind = 'screenshot', badge, className, style, testId, onOpen, children }: {
  file: string;
  url: string;
  shape?: Shape;
  badge?: string;
  className?: string;
  style?: CSSProperties;
  testId?: string;
  onOpen?: (file: string) => void;
  children: ReactNode;
}) {
  const cls = `${tile} ${opens}${className === undefined ? '' : ` ${className}`}`;
  const body = (
    <>
      <span className={`${frame} ${shape[kind]}`}>
        {badge === undefined ? null : <span className={seqBadge}>{badge}</span>}
        <img className={img[kind]} alt="" src={url} />
      </span>
      {children}
    </>
  );
  if (onOpen === undefined) return <a className={cls} style={style} href={url} target="_blank" rel="noreferrer" data-testid={testId}>{body}</a>;
  return <button type="button" className={cls} style={style} data-testid={testId} onClick={() => onOpen(file)}>{body}</button>;
}

/** The place of a PNG that is not there. `why` is the text in the dashed box, `children` the caption. */
export function PngGap({ why, shape: kind = 'screenshot', state, testId, children }: {
  why: ReactNode;
  shape?: Shape;
  state?: 'live' | 'stopped';
  testId?: string;
  children: ReactNode;
}) {
  return (
    <div className={tile}>
      <div className={`${gap} ${shape[kind]}`} data-state={state} data-testid={testId}>{why}</div>
      {children}
    </div>
  );
}

/** One PNG of a mockup version. A file that is gone keeps its tile and says so. */
export function MockupThumb({ png: { file, url, width, height }, version, testId, onOpen }: {
  png: { file: string; url: string | null; width: number | null; height: number | null };
  version: string;
  /** The block that holds the PNGs, such as `refinement.mockup`. */
  testId: string;
  onOpen?: (file: string) => void;
}) {
  const id = `${testId}.png.${file}`;
  if (url === null) {
    return (
      <PngGap shape="mockup" why="not in the run folder" testId={`${testId}.missing.${file}`}>
        <span className={captionName} data-testid={id}>{file}</span>
      </PngGap>
    );
  }
  const size = pixelSize({ width, height });
  return (
    <PngThumb file={file} url={url} shape="mockup" testId={id} onOpen={onOpen}>
      <span className={captionName}>{file}</span>
      <span className={captionMeta}>{size === null ? version : `${size} \u00b7 ${version}`}</span>
    </PngThumb>
  );
}
