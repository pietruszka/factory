import { EditorLink } from '../../components/editor-link';
import { MockupThumb } from '../../components/png-thumb';
import { microLabel } from '../../components/section-header.css';
import type { RefinementBody } from '../../hooks/use-refinement';
import { RefinementPanel } from './refinement-panel';
import { fileName, files, muted, previews } from './refinement.css';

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
        {mockup.pngs.map((png) => <MockupThumb key={png.file} png={png} version={mockup.version_name} testId="refinement.mockup" />)}
        <div className={files}>
          <p className={microLabel}>Files</p>
          {[{ file: mockup.file, path: mockup.file }, ...mockup.pngs.map(({ file }) => ({ file, path: `mockup/${file}` }))].map(({ file, path }) => (
            <p key={file} className={fileName} data-testid={`refinement.mockup.file.${file}`}><EditorLink root="run" path={path}>{file}</EditorLink></p>
          ))}
          <p className={muted}>Approval happens with factory resume, not from this page.</p>
        </div>
      </div>
    </RefinementPanel>
  );
}
