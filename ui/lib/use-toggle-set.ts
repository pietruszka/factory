import { useCallback, useState } from 'react';

/** The ids of the open rows, and a function that opens or closes one. */
export function useToggleSet<T>(): [ReadonlySet<T>, (id: T) => void] {
  const [ids, setIds] = useState<ReadonlySet<T>>(() => new Set());
  const toggle = useCallback((id: T): void => {
    setIds((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  return [ids, toggle];
}
