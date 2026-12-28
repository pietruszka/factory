import { useServer } from './use-server';

/** Milliseconds between polls, 1000 until `GET /api/server` answers. */
export function usePollInterval(): number {
  const serverInfo = useServer();
  return serverInfo.data?.server.poll_interval_ms ?? 1000;
}
