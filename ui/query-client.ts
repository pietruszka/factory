import { QueryClient } from '@tanstack/react-query';

/** One client per mount. A shared client would reuse the first list response across tests. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}
