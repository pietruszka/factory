import { microLabel } from '../../components/section-header.css';
import type { RefinementBody } from '../../hooks/use-refinement';
import { RefinementPanel } from './refinement-panel';
import { fileName, files, muted, preview, previews } from './refinement.css';

export function Mockup({ mockup, approval }: Pick<RefinementBody, 'mockup' | 'approval'>) {
  const approved = approval !== null;
  if (mockup === null) {
    return (
      <RefinementPanel title="Mockup">
        <p className={muted} data-testid="refinement.mockup.none">No mockup saved for this run.</p>
      </RefinementPanel>
    );
  }
  return (
    <RefinementPanel title="Mockup" note={{ text: `saved version ${mockup.version_name} · ${approved ? `${mockup.pngs.length} PNG · approved` : `id ${mockup.version_id}`}`, testId: 'refinement.mockup.version' }}>
      <div className={previews}>
        {mockup.pngs.map((png) => (
          <a key={png.file} className={preview} href={png.url} target="_blank" rel="noreferrer" data-testid={`refinement.mockup.png.${png.file}`}>
            <img src={png.url} alt={`${png.file}, ${mockup.version_name}`} />
            <span className={fileName}>{png.file}</span>
            <span className={muted}>{png.width === null ? mockup.version_name : `${png.width}×${png.height} · ${mockup.version_name}`}</span>
          </a>
        ))}
        <div className={files}>
          <p className={microLabel}>Files</p>
          {[mockup.file, ...mockup.pngs.map((png) => png.file)].map((file) => <p key={file} className={fileName}>{file}</p>)}
          <p className={muted}>Approval happens with factory resume, not from this page.</p>
        </div>
      </div>
    </RefinementPanel>
  );
}
