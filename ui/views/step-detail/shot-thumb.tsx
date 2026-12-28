import type { CSSProperties, ReactNode } from 'react';

import type { ScreenshotShot } from '../../hooks/use-screenshots';
import { byteSize, localClock, viewerZone } from '../../format';
import { seqBadge, shotButton, shotCaption, shotFrame, shotImg, shotMeta, shotName } from './step-detail.css';

export function seqOf(shot: { sequence: number }): string {
  return String(shot.sequence).padStart(2, '0');
}

/** A saved PNG that opens full-res. `children` is the caption. */
export function PngThumb({ file, url, badge, className, style, onOpen, children }: {
  file: string;
  url: string;
  badge?: string;
  className?: string;
  style?: CSSProperties;
  onOpen: (file: string) => void;
  children: ReactNode;
}) {
  return (
    <button type="button" className={className === undefined ? shotButton : `${shotButton} ${className}`} style={style} onClick={() => onOpen(file)}>
      <span className={shotFrame}>
        {badge === undefined ? null : <span className={seqBadge}>{badge}</span>}
        <img className={shotImg} alt="" src={url} />
      </span>
      {children}
    </button>
  );
}

/** A screenshot that opens full-res. `short` is the one-line caption with no sequence badge. */
export function ShotThumb({ shot, short = false, className, style, onOpen }: {
  shot: ScreenshotShot;
  short?: boolean;
  className?: string;
  style?: CSSProperties;
  onOpen: (file: string) => void;
}) {
  const name = <span className={shotName} data-testid={`step-detail.screenshots.shot.${shot.file}`}>{shot.file}</span>;
  const clock = localClock(shot.at, viewerZone());
  return (
    <PngThumb file={shot.file} url={shot.url} badge={short ? undefined : seqOf(shot)} className={className} style={style} onOpen={onOpen}>
      {short ? (
        <span className={shotCaption}>
          {name}
          <span className={shotMeta}>{` \u00b7 ${clock}`}</span>
        </span>
      ) : (
        <>
          {name}
          <span className={shotMeta}>{`${clock}  \u00b7  ${shot.width}\u00d7${shot.height}  \u00b7  ${byteSize(shot.bytes)}`}</span>
        </>
      )}
    </PngThumb>
  );
}
