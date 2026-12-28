import type { CSSProperties } from 'react';

import type { ScreenshotShot } from '../../hooks/use-screenshots';
import { byteSize } from '../../format';
import { localClock, viewerZone } from './clock';
import { seqBadge, shotButton, shotCaption, shotFrame, shotImg, shotMeta, shotName } from './step-detail.css';

export function seqOf(shot: { sequence: number }): string {
  return String(shot.sequence).padStart(2, '0');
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
    <button type="button" className={className === undefined ? shotButton : `${shotButton} ${className}`} style={style} onClick={() => onOpen(shot.file)}>
      <span className={shotFrame}>
        {short ? null : <span className={seqBadge}>{seqOf(shot)}</span>}
        <img className={shotImg} alt="" src={shot.url} />
      </span>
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
    </button>
  );
}
