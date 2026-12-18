import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { z } from 'zod';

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
    empty_reason: z.enum(['missing', 'expired']).nullable(),
    prompt_path: z.string(),
    prompt_bytes: z.number().nullable(),
    records: z.array(recordSchema),
  }).nullable(),
});

export type ConversationResponse = z.infer<typeof conversationSchema>;
export type ConversationRecord = z.infer<typeof recordSchema>;

/**
 * Historical JSON for the Conversation tab. While the step is running and the page has
 * `EventSource`, the stream is the record list (the server replays the file, then tails it).
 */
export function useConversation(runId: string | null, step: string | null, attempt: string | null, enabled: boolean) {
  const ready = enabled && runId !== null && step !== null && attempt !== null;
  const query = useQuery({
    queryKey: ['conversation', runId, step, attempt],
    enabled: ready,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<ConversationResponse> => {
      const response = await fetch(new URL(
        `/api/runs/${runId ?? ''}/steps/${step ?? ''}/${attempt ?? ''}/conversation`,
        window.location.href,
      ));
      if (!response.ok) throw new Error('conversation failed');
      const json: unknown = await response.json();
      const parsed = conversationSchema.safeParse(json);
      if (!parsed.success) throw new Error('conversation body');
      return parsed.data;
    },
  });
  const live = query.data?.conversation?.live === true;
  const [stream, setStream] = useState<ConversationRecord[] | null>(null);
  useEffect(() => {
    if (!ready || !live || typeof EventSource !== 'function') {
      setStream(null);
      return;
    }
    const source = new EventSource(new URL(
      `/api/runs/${runId ?? ''}/steps/${step ?? ''}/${attempt ?? ''}/conversation/stream`,
      window.location.href,
    ));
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
  }, [ready, live, runId, step, attempt]);
  const records = stream ?? query.data?.conversation?.records ?? [];
  return { query, records };
}
