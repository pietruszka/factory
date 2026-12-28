import { MockupThumb } from '../../components/png-thumb';
import type { StepFiles } from '../../hooks/use-run-step';
import { mockupGrid } from './step-detail.css';

export type Mockup = NonNullable<StepFiles['mockup_outputs']>;

/** Why this drawing has no PNGs. Null when it exported the version. */
export function mockupGap({ gap, sent_back_to }: Mockup): { title: string; why: string } | null {
  if (gap === null) return null;
  if (gap === 'sent_back') return { title: 'This drawing was sent back', why: `It had overlapping layers, so ${sent_back_to ?? 'a fix step'} drew the version again. This step exported no PNGs.` };
  if (gap === 'malformed') return { title: 'The export cannot be read', why: 'The mockup_exported event of this version is malformed, so its PNGs are not known.' };
  return { title: 'No mockup exported by this step', why: 'There is no mockup_exported event for this step, so there are no PNGs to show.' };
}

/** The drawing of the same version that ran before `step`. Undefined for the first one. */
export function drawingBefore(drawings: Mockup['drawings'], step: string): Mockup['drawings'][number] | undefined {
  return drawings[drawings.findIndex((drawing) => drawing.step === step) - 1];
}

/** The PNGs of one version. */
export function MockupGrid({ pngs, version, onOpen }: { pngs: Mockup['pngs']; version: string; onOpen: (file: string) => void }) {
  return (
    <div className={mockupGrid}>
      {pngs.map((png) => <MockupThumb key={png.file} png={png} version={version} testId="step-detail.mockups" onOpen={onOpen} />)}
    </div>
  );
}
