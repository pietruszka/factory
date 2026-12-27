import { useEffect, useRef, useState } from 'react';

import type { ScreenshotShot } from '../../hooks/use-screenshots';
import { localClock, viewerZone } from '../../format';
import { shotLabel } from './screenshot-gallery';
import {
  navButton,
  viewerActual,
  viewerBackdrop,
  viewerBar,
  viewerClose,
  viewerCount,
  viewerFrame,
  viewerHint,
  viewerImg,
  viewerKey,
  viewerMeta,
  viewerName,
  viewerNav,
  viewerPanel,
  viewerSide,
  viewerStage,
  viewerSub,
  viewerTitle,
  viewerValue,
  zoomButton,
  zoomToggle,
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
  const first = shots[0];
  const last = shots[shots.length - 1];
  const span = first === undefined || last === undefined ? '' : `${first.file} \u2026 ${last.file}`;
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
          <div className={viewerTitle}>
            <p id="step-detail.screenshots.viewer.title" className={viewerName}>{shot.file}</p>
            <p className={viewerSub}>{`#${index + 1} of attempt ${attempt} \u00b7 ${stem}`}</p>
          </div>
          <div className={zoomToggle}>
            <button type="button" className={zoomButton} aria-pressed={fit} data-testid="step-detail.screenshots.viewer.fit" onClick={() => setFit(true)}>Fit</button>
            <button type="button" className={zoomButton} aria-pressed={!fit} data-testid="step-detail.screenshots.viewer.actual" onClick={() => setFit(false)}>1:1</button>
          </div>
          <div className={viewerNav}>
            <button type="button" className={navButton} data-testid="step-detail.screenshots.viewer.prev" disabled={prev === undefined} onClick={() => prev !== undefined && onMove(prev.file)}>{'\u2190 Prev'}</button>
            <span className={viewerCount}>{`${index + 1} of ${shots.length}`}</span>
            <button type="button" className={navButton} data-testid="step-detail.screenshots.viewer.next" disabled={next === undefined} onClick={() => next !== undefined && onMove(next.file)}>{'Next \u2192'}</button>
            <button type="button" ref={closeRef} className={`${navButton} ${viewerClose}`} aria-label="Close" data-testid="step-detail.screenshots.viewer.close" onClick={onClose}>{'\u2715'}</button>
          </div>
        </div>
        <div className={viewerStage}>
          <button type="button" className={viewerSide} aria-label="Prev" disabled={prev === undefined} onClick={() => prev !== undefined && onMove(prev.file)}>{'\u2039'}</button>
          <div className={viewerFrame} data-fit={mode}>
            <img className={fit ? viewerImg : viewerActual} alt={shot.file} src={shot.url} />
          </div>
          <button type="button" className={viewerSide} aria-label="Next" disabled={next === undefined} onClick={() => next !== undefined && onMove(next.file)}>{'\u203a'}</button>
        </div>
        <div className={viewerMeta}>
          <div>
            <span className={viewerKey}>FILE</span>
            <span className={viewerValue} data-testid="step-detail.screenshots.viewer.file">{`${dir}/${shot.file}`}</span>
          </div>
          <div>
            <span className={viewerKey}>CAPTURED</span>
            <span className={viewerValue} data-testid="step-detail.screenshots.viewer.captured">{localClock(shot.at, viewerZone())}</span>
          </div>
          <div>
            <span className={viewerKey}>SIZE</span>
            <span className={viewerValue} data-testid="step-detail.screenshots.viewer.size">{shotLabel(shot)}</span>
          </div>
          <div>
            <span className={viewerKey}>MODE</span>
            <span className={viewerValue} data-testid="step-detail.screenshots.viewer.mode">read-only · PNG as saved</span>
          </div>
        </div>
        <p className={viewerHint}>{`\u2190 \u2192 step through ${span} of this attempt \u00b7 Esc closes \u00b7 Fit scales to the panel, 1:1 shows native pixels with scroll`}</p>
      </div>
    </div>
  );
}
