import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

const serverSchema = z.object({
  schema_version: z.literal(1),
  server: z.object({
    host: z.string(),
    port: z.number(),
    factory_version: z.string(),
    db_schema_version: z.number().nullable(),
    poll_interval_ms: z.number(),
  }),
});

export type ServerBody = z.infer<typeof serverSchema>;
export type ServerInfo = ServerBody['server'];

export function useServer() {
  return useQuery({
    queryKey: ['server'],
    // One read per page load. host, port, version and the poll interval are fixed at listen, and a missing db is not opened later.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<ServerBody> => {
      // Node fetch rejects a path-only URL. The browser would resolve it against the page.
      const response = await fetch(new URL('/api/server', window.location.href));
      if (!response.ok) throw new Error('server failed');
      const json: unknown = await response.json();
      const parsed = serverSchema.safeParse(json);
      if (!parsed.success) throw new Error('server body');
      return parsed.data;
    },
  });
}
