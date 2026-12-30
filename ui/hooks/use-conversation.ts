import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { z } from 'zod';

import { POLL_OPTIONS, request, runUrl } from './request';
import { usePollInterval } from './use-poll-interval';

const recordSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('prompt'), path: z.string(), text: z.string(), at: z.string() }),
  z.object({ kind: z.literal('stdout'), line: z.string(), at: z.string() }),
  z.object({ kind: z.literal('stderr'), line: z.string(), at: z.string() }),
  z.object({
    kind: z.literal('exit'),
    code: z.number().nullable(),
    signal: z.string().nullable(),
    timed_out: z.boolean(),
    stopped: z.enum(['timeout', 'killed']).nullable(),
    at: z.string(),
  }),
]);

const conversationSchema = z.object({
  schema_version: z.literal(1),
  conversation: z.object({
    stem: z.string(),
    live: z.boolean(),
    secrets: z.number(),
    empty_reason: z.enum(['missing']).nullable(),
    prompt_path: z.string(),
    prompt_bytes: z.number().nullable(),
    records: z.array(recordSchema),
  }).nullable(),
});

export type ConversationRecord = z.infer<typeof recordSchema>;
export type ConversationBody = NonNullable<z.infer<typeof conversationSchema>['conversation']>;

/**
 * Historical JSON loads with the step so the tab can show the event count.
 * `openStream` is the live tail, and only while the Conversation tab is selected.
 * `poll` is for a running step that has no stream.
 */
export function useConversation(runId: string | null, step: string | null, attempt: string | null, openStream: boolean, poll = false) {
  const interval = usePollInterval();
  const ready = runId !== null && step !== null && attempt !== null;
  const query = useQuery({
    queryKey: ['conversation', runId, step, attempt],
    enabled: ready,
    refetchInterval: poll ? interval : false,
    ...POLL_OPTIONS,
    queryFn: () => request('conversation', runUrl(runId, 'steps', step, attempt, 'conversation'), conversationSchema),
  });
  const live = query.data?.conversation?.live === true;
  const [stream, setStream] = useState<ConversationRecord[] | null>(null);
  useEffect(() => {
    if (!openStream || !ready || !live || typeof EventSource !== 'function') {
      setStream(null);
      return;
    }
    const source = new EventSource(runUrl(runId, 'steps', step, attempt, 'conversation', 'stream'));
    const seen: ConversationRecord[] = [];
    const onRecord = (event: Event): void => {
      const data = (event as MessageEvent).data;
      if (typeof data !== 'string') return;
      try {
        const parsed: unknown = JSON.parse(data);
        const record = recordSchema.safeParse(parsed);
        if (!record.success) return;
        seen.push(record.data);
        setStream([...seen]);
      } catch {
        // A frame that is not JSON is skipped. The next line still arrives.
      }
    };
    source.addEventListener('record', onRecord);
    source.addEventListener('done', () => source.close());
    return () => source.close();
  }, [openStream, ready, live, runId, step, attempt]);
  const records = stream ?? query.data?.conversation?.records ?? [];
  return { query, records };
}
