import { useEffect, useState } from 'react';

import { copyButton } from './copy-button.css';

const RESET_MS = 10_000;

/** Writes `text` to the browser clipboard, says how it went, then returns to `label` after 10 s. */
export function CopyButton({ text, label, testId, className }: {
  text: string;
  label: string;
  testId: string;
  className?: string;
}) {
  // A new object per click, so a second click restarts the timer.
  const [result, setResult] = useState<{ ok: boolean } | null>(null);
  useEffect(() => {
    if (result === null) return;
    const timer = setTimeout(() => setResult(null), RESET_MS);
    return () => clearTimeout(timer);
  }, [result]);
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setResult({ ok: true });
    } catch {
      setResult({ ok: false });
    }
  }
  return (
    <button
      type="button"
      className={className === undefined ? copyButton : `${copyButton} ${className}`}
      data-testid={testId}
      onClick={() => void copy()}
    >
      {result === null ? label : result.ok ? 'Copied' : 'Copy failed'}
    </button>
  );
}
