import { useEffect, useRef, useState, type ReactNode } from 'react';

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

/** The pop-up over a tab of saved PNGs. `shots` is the order Prev and Next follow. */
export function PngViewer({ shots, file, sub, facts, scope, testId, onClose, onMove }: {
  shots: readonly { file: string; url: string }[];
  file: string;
  sub: string;
  facts: readonly { id: string; label: string; value: ReactNode }[];
  /** What `shots` holds, for the hint: `attempt` or `version`. */
  scope: string;
  testId: string;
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
        aria-labelledby={`${testId}.title`}
        data-testid={testId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className={viewerBar}>
          <div className={viewerTitle}>
            <p id={`${testId}.title`} className={viewerName}>{shot.file}</p>
            <p className={viewerSub}>{sub}</p>
          </div>
          <div className={zoomToggle}>
            <button type="button" className={zoomButton} aria-pressed={fit} data-testid={`${testId}.fit`} onClick={() => setFit(true)}>Fit</button>
            <button type="button" className={zoomButton} aria-pressed={!fit} data-testid={`${testId}.actual`} onClick={() => setFit(false)}>1:1</button>
          </div>
          <div className={viewerNav}>
            <button type="button" className={navButton} data-testid={`${testId}.prev`} disabled={prev === undefined} onClick={() => prev !== undefined && onMove(prev.file)}>{'\u2190 Prev'}</button>
            <span className={viewerCount}>{`${index + 1} of ${shots.length}`}</span>
            <button type="button" className={navButton} data-testid={`${testId}.next`} disabled={next === undefined} onClick={() => next !== undefined && onMove(next.file)}>{'Next \u2192'}</button>
            <button type="button" ref={closeRef} className={`${navButton} ${viewerClose}`} aria-label="Close" data-testid={`${testId}.close`} onClick={onClose}>{'\u2715'}</button>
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
          {facts.map((fact) => (
            <div key={fact.id}>
              <span className={viewerKey}>{fact.label}</span>
              <span className={viewerValue} data-testid={`${testId}.${fact.id}`}>{fact.value}</span>
            </div>
          ))}
        </div>
        <p className={viewerHint}>{`\u2190 \u2192 step through ${span} of this ${scope} \u00b7 Esc closes \u00b7 Fit scales to the panel, 1:1 shows native pixels with scroll`}</p>
      </div>
    </div>
  );
}
