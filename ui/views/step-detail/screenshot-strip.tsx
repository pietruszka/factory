import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import type { ScreenshotShot } from '../../hooks/use-screenshots';
import { ShotThumb } from './shot-thumb';
import { StripHeader } from './strip-header';
import { note, stack, stripFoot, stripGrid, stripLine, stripPad } from './step-detail.css';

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
        <StripHeader line={line} lineClass={stripLine} total={shots.length} testId="step-detail.screenshots" onViewAll={onViewAll} />
        <div className={stripGrid}>
          {recent.map((shot) => (
            <ShotThumb key={shot.file} shot={shot} short onOpen={onOpen} />
          ))}
        </div>
      </Panel>
      <p className={stripFoot}>{`Thumbnails are the full-res PNGs scaled by the browser (CSS). Click one to open it full-res, or View all ${shots.length} \u2192 to open the Screenshots tab.`}</p>
    </section>
  );
}
