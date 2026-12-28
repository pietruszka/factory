import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { request } from './request';

const serverSchema = z.object({
  schema_version: z.literal(1),
  server: z.object({
    host: z.string(),
    port: z.number(),
    factory_version: z.string(),
    db_schema_version: z.number().nullable(),
    poll_interval_ms: z.number(),
    editor: z.enum(['vscode', 'cursor']).default('vscode'),
  }),
});

export type ServerInfo = z.infer<typeof serverSchema>['server'];

export function useServer() {
  return useQuery({
    queryKey: ['server'],
    // One read per page load. host, port, version and the poll interval are fixed at listen, and a missing db is not opened later.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    queryFn: () => request('server', '/api/server', serverSchema),
  });
}
