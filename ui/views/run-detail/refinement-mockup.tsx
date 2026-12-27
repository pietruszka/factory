import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import type { RefinementBody } from '../../hooks/use-refinement';
import { muted, preview, previews, title } from './refinement.css';

export function Mockup({ mockup }: { mockup: RefinementBody['mockup'] }) {
  if (mockup === null) {
    return (
      <Panel pad="rail">
        <SectionHeader title="Mockup" />
        <p className={muted} data-testid="refinement.mockup.none">No mockup saved for this run.</p>
      </Panel>
    );
  }
  return (
    <Panel pad="rail">
      <SectionHeader title="Mockup">
        <span className={muted} data-testid="refinement.mockup.version">{`saved version ${mockup.version_name} · id ${mockup.version_id}`}</span>
      </SectionHeader>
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
    </Panel>
  );
}
