import type { StepFiles } from '../../hooks/use-run-step';
import { PngThumb } from './shot-thumb';
import { mockupGrid, pendingBox, shotButton, shotMeta, shotName } from './step-detail.css';

export type Mockup = NonNullable<StepFiles['mockup_outputs']>;

/** Why this drawing has no PNGs. Null when it exported the version. */
export function mockupGap({ gap, sent_back_to }: Mockup): { title: string; why: string } | null {
  if (gap === null) return null;
  if (gap === 'sent_back') return { title: 'This drawing was sent back', why: `It had overlapping layers, so ${sent_back_to ?? 'a fix step'} drew the version again. This step exported no PNGs.` };
  if (gap === 'malformed') return { title: 'The export cannot be read', why: 'The mockup_exported event of this version is malformed, so its PNGs are not known.' };
  return { title: 'No mockup exported by this step', why: 'There is no mockup_exported event for this step, so there are no PNGs to show.' };
}

/** The PNGs of one version. A file that is gone keeps its tile and says so. */
export function MockupGrid({ pngs, version, onOpen }: { pngs: Mockup['pngs']; version: string; onOpen: (file: string) => void }) {
  return (
    <div className={mockupGrid}>
      {pngs.map(({ file, url, width, height }) => {
        const name = <span className={shotName} data-testid={`step-detail.mockups.png.${file}`}>{file}</span>;
        if (url === null) {
          return (
            <div key={file} className={shotButton}>
              <div className={pendingBox} data-testid={`step-detail.mockups.missing.${file}`}>not in the run folder</div>
              {name}
            </div>
          );
        }
        return (
          <PngThumb key={file} file={file} url={url} onOpen={onOpen}>
            {name}
            <span className={shotMeta}>{width === null || height === null ? version : `${width}\u00d7${height} \u00b7 ${version}`}</span>
          </PngThumb>
        );
      })}
    </div>
  );
}
