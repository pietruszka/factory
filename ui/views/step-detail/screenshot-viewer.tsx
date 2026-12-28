import type { ScreenshotShot } from '../../hooks/use-screenshots';
import { EditorLink } from '../../components/editor-link';
import { localClock, viewerZone } from '../../format';
import { PngViewer } from './png-viewer';
import { shotLabel } from './screenshot-gallery';

export function ScreenshotViewer({ shots, file, attempt, stem, dir, onClose, onMove }: {
  shots: readonly ScreenshotShot[];
  file: string;
  attempt: string;
  stem: string;
  dir: string;
  onClose: () => void;
  onMove: (file: string) => void;
}) {
  const index = shots.findIndex((shot) => shot.file === file);
  const shot = shots[index];
  if (shot === undefined) return null;
  const path = `${dir}/${shot.file}`;
  return (
    <PngViewer
      shots={shots}
      file={file}
      sub={`#${index + 1} of attempt ${attempt} \u00b7 ${stem}`}
      facts={[
        { id: 'file', label: 'FILE', value: <EditorLink root="run" path={path}>{path}</EditorLink> },
        { id: 'captured', label: 'CAPTURED', value: localClock(shot.at, viewerZone()) },
        { id: 'size', label: 'SIZE', value: shotLabel(shot) },
        { id: 'mode', label: 'MODE', value: 'read-only \u00b7 PNG as saved' },
      ]}
      scope="attempt"
      testId="step-detail.screenshots.viewer"
      onClose={onClose}
      onMove={onMove}
    />
  );
}
