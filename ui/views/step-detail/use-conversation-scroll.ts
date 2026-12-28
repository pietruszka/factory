import { useEffect, useRef, useState } from 'react';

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
