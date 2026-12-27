import { segmented, segmentedButton } from './segmented.css';

/** The Rendered / Raw control of a markdown viewer. */
export function RenderedRaw({ mode, onMode, testId }: {
  mode: 'rendered' | 'raw';
  onMode: (next: 'rendered' | 'raw') => void;
  testId: string;
}) {
  return (
    <div className={segmented} data-testid={testId} data-state={mode}>
      <button type="button" className={segmentedButton} data-testid={`${testId}.rendered`} aria-pressed={mode === 'rendered'} onClick={() => onMode('rendered')}>Rendered</button>
      <button type="button" className={segmentedButton} data-testid={`${testId}.raw`} aria-pressed={mode === 'raw'} onClick={() => onMode('raw')}>Raw</button>
    </div>
  );
}
