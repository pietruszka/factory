import { useEffect, useRef, useState } from 'react';

import type { ScreenshotShot } from '../../hooks/use-screenshots';
import { localClock, viewerZone } from './clock';
import { shotLabel } from './screenshot-gallery';
import {
  viewerActual,
  viewerBackdrop,
  viewerBar,
  viewerClose,
  viewerFile,
  viewerFrame,
  viewerImg,
  viewerPanel,
  viewerSide,
} from './step-detail.css';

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
  const shot = index < 0 ? undefined : shots[index];
  const [fit, setFit] = useState(true);
  const closeRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const prev = index > 0 ? shots[index - 1] : undefined;
  const next = index >= 0 && index < shots.length - 1 ? shots[index + 1] : undefined;
  useEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => {
      opener.current?.focus();
    };
  }, []);
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowLeft' && prev !== undefined) {
        event.preventDefault();
        onMove(prev.file);
      } else if (event.key === 'ArrowRight' && next !== undefined) {
        event.preventDefault();
        onMove(next.file);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onMove, prev, next]);
  if (shot === undefined) return null;
  const mode = fit ? 'fit' : 'actual';
  return (
    <div className={viewerBackdrop} onClick={onClose}>
      <div
        className={viewerPanel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="step-detail.screenshots.viewer.title"
        data-testid="step-detail.screenshots.viewer"
        onClick={(event) => event.stopPropagation()}
      >
        <div className={viewerBar}>
          <button type="button" aria-pressed={fit} data-testid="step-detail.screenshots.viewer.fit" onClick={() => setFit(true)}>Fit</button>
          <button type="button" aria-pressed={!fit} data-testid="step-detail.screenshots.viewer.actual" onClick={() => setFit(false)}>1:1</button>
          <button type="button" data-testid="step-detail.screenshots.viewer.prev" disabled={prev === undefined} onClick={() => prev !== undefined && onMove(prev.file)}>Prev</button>
          <span>{`${index + 1} of ${shots.length}`}</span>
          <button type="button" data-testid="step-detail.screenshots.viewer.next" disabled={next === undefined} onClick={() => next !== undefined && onMove(next.file)}>Next</button>
          <button type="button" ref={closeRef} className={viewerClose} data-testid="step-detail.screenshots.viewer.close" onClick={onClose}>Close</button>
        </div>
        <p id="step-detail.screenshots.viewer.title">{shot.file}</p>
        <p>{`#${index + 1} of attempt ${attempt} \u00b7 ${stem}`}</p>
        <div className={viewerFrame} data-fit={mode}>
          <button type="button" className={viewerSide} aria-label="Prev" disabled={prev === undefined} onClick={() => prev !== undefined && onMove(prev.file)}>{'\u2039'}</button>
          <img className={fit ? viewerImg : viewerActual} alt={shot.file} src={shot.url} />
          <button type="button" className={viewerSide} aria-label="Next" disabled={next === undefined} onClick={() => next !== undefined && onMove(next.file)}>{'\u203a'}</button>
        </div>
        <p>FILE <span className={viewerFile} data-testid="step-detail.screenshots.viewer.file">{`${dir}/${shot.file}`}</span></p>
        <p>CAPTURED <span data-testid="step-detail.screenshots.viewer.captured">{localClock(shot.at, viewerZone())}</span></p>
        <p>SIZE <span data-testid="step-detail.screenshots.viewer.size">{shotLabel(shot)}</span></p>
        <p data-testid="step-detail.screenshots.viewer.mode">read-only · PNG as saved</p>
      </div>
    </div>
  );
}
