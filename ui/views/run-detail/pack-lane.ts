export interface PackItem {
  id: string;
  left: number;
  barRight: number;
  labelWidth: number;
  edge: boolean;
}

export interface PackedItem {
  id: string;
  row: number;
  spanLeft: number;
  spanRight: number;
}

/** Greedy first-fit: each item takes the first sub-row whose occupied right is free. */
export function packLane(items: readonly PackItem[], gap = 1): { rows: number; items: PackedItem[] } {
  const order = [...items].sort((a, b) => a.left - b.left || a.id.localeCompare(b.id));
  const rights: number[] = [];
  const placed = new Map<string, PackedItem>();
  for (const item of order) {
    const spanLeft = item.edge ? Math.min(item.left, item.barRight - item.labelWidth) : item.left;
    const spanRight = (item.edge ? item.barRight : Math.max(item.barRight, item.left + item.labelWidth)) + gap;
    let row = rights.findIndex((right) => spanLeft >= right);
    if (row < 0) {
      row = rights.length;
      rights.push(spanRight);
    } else {
      rights[row] = spanRight;
    }
    placed.set(item.id, { id: item.id, row, spanLeft, spanRight });
  }
  return {
    rows: Math.max(1, rights.length),
    items: items.map((item) => placed.get(item.id) ?? { id: item.id, row: 0, spanLeft: item.left, spanRight: item.barRight }),
  };
}
