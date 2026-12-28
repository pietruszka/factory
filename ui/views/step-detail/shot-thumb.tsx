import type { CSSProperties } from 'react';

import { PngThumb } from '../../components/png-thumb';
import type { ScreenshotShot } from '../../hooks/use-screenshots';
import { byteSize, localClock, pixelSize, viewerZone } from '../../format';
import { shotCaption, shotMeta, shotName } from './step-detail.css';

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
    <PngThumb file={shot.file} url={shot.url} badge={short ? undefined : seqOf(shot)} className={className} style={style} onOpen={onOpen}>
      {short ? (
        <span className={shotCaption}>
          {name}
          <span className={shotMeta}>{` \u00b7 ${clock}`}</span>
        </span>
      ) : (
        <>
          {name}
          <span className={shotMeta}>{`${clock}  \u00b7  ${pixelSize(shot)}  \u00b7  ${byteSize(shot.bytes)}`}</span>
        </>
      )}
    </PngThumb>
  );
}
