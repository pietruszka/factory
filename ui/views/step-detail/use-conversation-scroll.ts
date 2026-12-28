import { useEffect, useRef, useState } from 'react';

import type { ConversationBodyView } from './conversation-rows';
import { nextScroll, type ScrollState } from './conversation-scroll';

/** The auto-scroll state of the log. The screen calls it, not the tab, so a pause survives a switch of tab. */
export function useConversationScroll(recordCount: number) {
  const [scroll, setScroll] = useState<ScrollState>({ pinned: true, pending: 0 });
  const seenRecords = useRef(0);
  useEffect(() => {
    const added = recordCount - seenRecords.current;
    seenRecords.current = recordCount;
    if (added <= 0) return;
    setScroll((current) => {
      let next = current;
      for (let index = 0; index < added; index += 1) next = nextScroll(next, 'append');
      return next;
    });
  }, [recordCount]);
  return [scroll, setScroll] as const;
}

/**
 * Keeps the end of a running log in view while pinned, and unpins when the reader scrolls away from it.
 * Returns the ref for the node after the last line.
 */
export function useTailScroll({ running, pinned, body, onScroll }: {
  running: boolean;
  pinned: boolean;
  body: ConversationBodyView | null;
  onScroll: (next: ScrollState) => void;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!running || !pinned) return;
    const onWindowScroll = (): void => {
      const node = endRef.current;
      if (node === null) return;
      const away = node.getBoundingClientRect().bottom - window.innerHeight;
      if (away > 120) onScroll(nextScroll({ pinned: true, pending: 0 }, 'unpin'));
    };
    window.addEventListener('scroll', onWindowScroll, { passive: true });
    return () => window.removeEventListener('scroll', onWindowScroll);
  }, [running, pinned, onScroll]);
  useEffect(() => {
    if (!running || !pinned) return;
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [running, pinned, body]);
  return endRef;
}
