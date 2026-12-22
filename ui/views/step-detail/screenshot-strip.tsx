import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import { TextButton } from '../../components/text-button';
import type { ScreenshotShot } from '../../hooks/use-screenshots';
import { localClock, viewerZone } from './clock';
import { note, shotButton, shotCaption, shotFrame, shotImg, shotMeta, shotName, stack, stripFoot, stripGrid, stripLine, stripPad, stripShot, viewAll } from './step-detail.css';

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
      <SectionHeader title="Screenshots" variant="step">
        <p className={note}>{`${shots.length} saved \u00b7 ${dir}/`}</p>
      </SectionHeader>
      <Panel className={stripPad}>
        <SectionHeader variant="step">
          <p className={stripLine} data-testid="step-detail.screenshots.strip">{line}</p>
          <TextButton className={viewAll} testId="step-detail.screenshots.view-all" onClick={onViewAll}>{`View all ${shots.length} \u2192`}</TextButton>
        </SectionHeader>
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
      </Panel>
      <p className={stripFoot}>{`Thumbnails are the full-res PNGs scaled by the browser (CSS). Click one to open it full-res, or View all ${shots.length} \u2192 to open the Screenshots tab.`}</p>
    </section>
  );
}
