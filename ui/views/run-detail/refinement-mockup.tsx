import type { RefinementBody } from '../../hooks/use-refinement';
import { RefinementPanel } from './refinement-panel';
import { muted, preview, previews, title } from './refinement.css';

export function Mockup({ mockup }: { mockup: RefinementBody['mockup'] }) {
  if (mockup === null) {
    return (
      <RefinementPanel title="Mockup">
        <p className={muted} data-testid="refinement.mockup.none">No mockup saved for this run.</p>
      </RefinementPanel>
    );
  }
  return (
    <RefinementPanel title="Mockup" note={{ text: `saved version ${mockup.version_name} · id ${mockup.version_id}`, testId: 'refinement.mockup.version' }}>
      <div className={previews}>
        {mockup.pngs.map((png) => (
          <a key={png.file} className={preview} href={png.url} target="_blank" rel="noreferrer" data-testid={`refinement.mockup.png.${png.file}`}>
            <img src={png.url} alt={`${png.file}, ${mockup.version_name}`} />
            <span className={title}>{png.file}</span>
          </a>
        ))}
        <div>
          <p className={muted}>Files</p>
          {[mockup.file, ...mockup.pngs.map((png) => png.file), ...mockup.pdfs].map((file) => <p key={file} className={muted}>{file}</p>)}
          <p className={muted}>Approval happens with factory resume, not from this page.</p>
        </div>
      </div>
    </RefinementPanel>
  );
}
