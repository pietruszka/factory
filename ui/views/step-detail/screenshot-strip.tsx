import type { ScreenshotShot } from '../../hooks/use-screenshots';
import { heading } from '../run-detail/run-detail.css';
import { localClock, viewerZone } from './clock';
import { card, note, sectionHead, shotButton, shotCaption, shotFrame, shotImg, shotMeta, shotName, stack, stripFoot, stripGrid, stripLine, stripPad, stripShot, viewAll } from './step-detail.css';

export function ScreenshotStrip({ dir, attempt, shots, onViewAll, onOpen }: {
  dir: string;
  attempt: string;
  shots: readonly ScreenshotShot[];
  onViewAll: () => void;
  onOpen: (file: string) => void;
}) {
  const recent = shots.slice(-3);
  const line = `${recent.length} most recent of ${shots.length} \u00b7 attempt ${attempt}`;
  return (
    <section className={stack}>
      <div className={sectionHead}>
        <h2 className={heading}>Screenshots</h2>
        <p className={note}>{`${shots.length} saved \u00b7 ${dir}/`}</p>
      </div>
      <div className={`${card} ${stripPad}`}>
        <div className={sectionHead}>
          <p className={stripLine} data-testid="step-detail.screenshots.strip">{line}</p>
          <button type="button" className={viewAll} data-testid="step-detail.screenshots.view-all" onClick={onViewAll}>{`View all ${shots.length} \u2192`}</button>
        </div>
        <div className={stripGrid}>
          {recent.map((shot) => (
            <button key={shot.file} type="button" className={`${shotButton} ${stripShot}`} onClick={() => onOpen(shot.file)}>
              <span className={shotFrame}><img className={shotImg} alt="" src={shot.url} /></span>
              <span className={shotCaption}>
                <span className={shotName} data-testid={`step-detail.screenshots.shot.${shot.file}`}>{shot.file}</span>
                <span className={shotMeta}>{` \u00b7 ${localClock(shot.at, viewerZone())}`}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
      <p className={stripFoot}>{`Thumbnails are the full-res PNGs scaled by the browser (CSS). Click one to open it full-res, or View all ${shots.length} \u2192 to open the Screenshots tab.`}</p>
    </section>
  );
}
