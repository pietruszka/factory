import type { z } from 'zod';

/** Options every polling hook shares. The hook sets its own `refetchInterval`. */
export const POLL_OPTIONS = { refetchIntervalInBackground: true, refetchOnWindowFocus: false } as const;

/** `/api/runs/<id>/...` with every part encoded. A null part belongs to a disabled query, which never asks. */
export function runUrl(...parts: readonly (string | null)[]): URL {
  return new URL(`/api/runs/${parts.map((part) => encodeURIComponent(part ?? '')).join('/')}`, window.location.href);
}

/** GETs `url` and parses the body. `name` starts the error message. */
export async function request<Schema extends z.ZodType>(name: string, url: string | URL, schema: Schema): Promise<z.infer<Schema>> {
  // Node fetch rejects a path-only URL. The browser would resolve it against the page.
  const response = await fetch(new URL(url, window.location.href));
  if (!response.ok) throw new Error(`${name} failed`);
  const json: unknown = await response.json();
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new Error(`${name} body`);
  return parsed.data;
}
