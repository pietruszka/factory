import { EmptyPanel } from '../../components/empty-state';
import { Panel } from '../../components/panel';
import { byteSize, DASH } from '../../format';
import { MockupGrid, mockupGap, type Mockup } from './mockup-grid';
import { PngViewer } from './png-viewer';
import { mockupPad, note, stack, stripFoot } from './step-detail.css';

/** The line at the end of the tab bar while this tab is open. */
export function mockupsNote(outputs: Mockup | null): string {
  if (outputs === null || outputs.gap !== null) return 'no mockups';
  return `mockup/ \u00b7 ${outputs.pngs.length} PNGs \u00b7 ${outputs.version_name ?? DASH} \u00b7 full-res`;
}

function MockupViewer({ outputs, version, file, onOpen, onClose }: {
  outputs: Mockup;
  version: string;
  file: string;
  onOpen: (file: string) => void;
  onClose: () => void;
}) {
  const saved = outputs.pngs.flatMap((png) => png.url === null ? [] : [{ ...png, url: png.url }]);
  const index = saved.findIndex((png) => png.file === file);
  const png = saved[index];
  if (png === undefined) return null;
  const size = [png.width === null || png.height === null ? null : `${png.width}\u00d7${png.height}`, png.bytes === null ? null : byteSize(png.bytes)];
  return (
    <PngViewer
      shots={saved}
      file={file}
      sub={`#${index + 1} of version ${version}`}
      facts={[
        { id: 'file', label: 'FILE', value: `mockup/${png.file}` },
        { id: 'version', label: 'VERSION', value: version },
        { id: 'size', label: 'SIZE', value: size.filter((part) => part !== null).join(' \u00b7 ') || DASH },
        { id: 'mode', label: 'MODE', value: 'read-only \u00b7 PNG as saved' },
      ]}
      scope="version"
      testId="step-detail.mockups.viewer"
      onClose={onClose}
      onMove={onOpen}
    />
  );
}

export function MockupsTab({ runId, outputs, shot, onOpen, onClose }: {
  runId: string;
  outputs: Mockup;
  /** The file open in the viewer. */
  shot: string | null;
  onOpen: (file: string) => void;
  onClose: () => void;
}) {
  const gap = mockupGap(outputs);
  if (gap !== null) return <EmptyPanel as="h2" title={gap.title} why={gap.why} testId="step-detail.mockups.gap" />;
  const version = outputs.version_name ?? DASH;
  return (
    <div className={stack}>
      <p className={note} data-testid="step-detail.mockups.head">{`version ${version} \u00b7 ${outputs.pngs.length} frames \u00b7 click a mockup to open it full-res`}</p>
      <Panel className={mockupPad}>
        <MockupGrid pngs={outputs.pngs} version={version} onOpen={onOpen} />
      </Panel>
      <p className={stripFoot} data-testid="step-detail.mockups.foot">{`runs/${runId}/mockup/ \u00b7 ${outputs.pngs.length} PNGs \u00b7 full-res PNG`}</p>
      {shot === null ? null : <MockupViewer outputs={outputs} version={version} file={shot} onOpen={onOpen} onClose={onClose} />}
    </div>
  );
}
