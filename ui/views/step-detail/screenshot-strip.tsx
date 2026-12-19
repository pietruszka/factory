import type { ScreenshotShot } from '../../hooks/use-screenshots';
import { heading } from '../run-detail/run-detail.css';
import { localClock, viewerZone } from './clock';
import { shotLabel } from './screenshot-gallery';
import { note, sectionHead, shotButton, shotFrame, shotImg, shotMeta, shotName, stack, stripFoot, stripGrid } from './step-detail.css';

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
      <p data-testid="step-detail.screenshots.strip">{line}</p>
      <div className={stripGrid}>
        {recent.map((shot) => (
          <button key={shot.file} type="button" className={shotButton} onClick={() => onOpen(shot.file)}>
            <span className={shotFrame}><img className={shotImg} alt={shot.file} src={shot.url} /></span>
            <span className={shotName} data-testid={`step-detail.screenshots.shot.${shot.file}`}>{shot.file}</span>
            <span className={shotMeta}>{localClock(shot.at, viewerZone())}</span>
            <span className={shotMeta}>{shotLabel(shot)}</span>
          </button>
        ))}
      </div>
      <button type="button" data-testid="step-detail.screenshots.view-all" onClick={onViewAll}>{`View all ${shots.length} \u2192`}</button>
      <p className={stripFoot}>Thumbnails are the full-res PNGs scaled by the browser (CSS).</p>
    </section>
  );
}
