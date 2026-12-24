import type { SQLOutputValue } from 'node:sqlite';

import { z } from 'zod';

const nonemptyText = z.string().min(1);

export function textCell(value: SQLOutputValue | undefined): string | null {
  const parsed = nonemptyText.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function wholeNumber(value: SQLOutputValue | undefined): number | null {
  const parsed = z.number().safeParse(value);
  if (parsed.success) return parsed.data;
  const big = z.bigint().safeParse(value);
  return big.success ? Number(big.data) : null;
}
