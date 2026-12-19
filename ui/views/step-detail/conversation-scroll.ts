export interface ScrollState {
  pinned: boolean;
  pending: number;
}

/** `append` while pinned leaves `pending` at 0. `append` while unpinned adds 1. */
export function nextScroll(state: ScrollState, event: 'append' | 'pin' | 'unpin'): ScrollState {
  if (event === 'pin') return { pinned: true, pending: 0 };
  if (event === 'unpin') return { pinned: false, pending: state.pending };
  if (state.pinned) return { pinned: true, pending: 0 };
  return { pinned: false, pending: state.pending + 1 };
}

/** Whole seconds between the tool's `at` and the clock the view passes in. */
export function runningLabel(atMs: number, nowMs: number): string {
  return `running · ${Math.floor((nowMs - atMs) / 1000)}s`;
}

/** How long a finished tool call took, from its start line to its completed line. */
export function toolSpan(start: string, end: string): string | null {
  const ms = Date.parse(end) - Date.parse(start);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  if (ms < 100) return `${Math.round(ms)}ms`;
  if (ms < 10_000) return `${(Math.round(ms / 100) / 10).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes > 0 ? `${minutes}m ${rest}s` : `${rest}s`;
}
