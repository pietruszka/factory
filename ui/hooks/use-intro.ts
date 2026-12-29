import { useQueryClient } from '@tanstack/react-query';

// One client per page load (see Providers), so this holds until a refresh.
const played = new WeakSet<object>();

/** The loading effect is for the first screen only. `done` is safe to call in render: it only ever adds. */
export function useIntro(): { played: () => boolean; done: () => void } {
  const client = useQueryClient();
  return { played: () => played.has(client), done: () => void played.add(client) };
}
