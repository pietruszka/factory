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
