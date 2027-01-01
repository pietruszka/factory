import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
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

type ConversationResponse = z.infer<typeof conversationSchema>;

/** The stream sends the log from its first line, so it replaces the loaded log only once it holds more lines. */
function withStreamed(page: ConversationResponse | undefined, records: readonly ConversationRecord[]): ConversationResponse | undefined {
  const body = page?.conversation ?? null;
  if (page === undefined || body === null || records.length <= body.records.length) return page;
  const added = JSON.stringify(records.slice(body.records.length)).split('[REDACTED]').length - 1;
  return { ...page, conversation: { ...body, empty_reason: null, secrets: body.secrets + added, records: [...records] } };
}

/**
 * Historical JSON loads with the step so the tab can show the event count.
 * `openStream` is the live tail, and only while the Conversation tab is selected. Its lines go into the loaded log,
 * so they stay when the tab is left.
 * `poll` is for a running step that has no stream.
 */
export function useConversation(runId: string | null, step: string | null, attempt: string | null, openStream: boolean, poll = false) {
  const interval = usePollInterval();
  const queryClient = useQueryClient();
  const ready = runId !== null && step !== null && attempt !== null;
  const query = useQuery({
    queryKey: ['conversation', runId, step, attempt],
    enabled: ready,
    refetchInterval: poll ? interval : false,
    ...POLL_OPTIONS,
    queryFn: () => request('conversation', runUrl(runId, 'steps', step, attempt, 'conversation'), conversationSchema),
  });
  const live = query.data?.conversation?.live === true;
  useEffect(() => {
    if (!openStream || !ready || !live || typeof EventSource !== 'function') return;
    const source = new EventSource(runUrl(runId, 'steps', step, attempt, 'conversation', 'stream'));
    let seen: ConversationRecord[] = [];
    const onRecord = (event: Event): void => {
      const data = (event as MessageEvent).data;
      if (typeof data !== 'string') return;
      try {
        const parsed: unknown = JSON.parse(data);
        const record = recordSchema.safeParse(parsed);
        if (!record.success) return;
        seen.push(record.data);
      } catch {
        // A frame that is not JSON is skipped. The next line still arrives.
        return;
      }
      queryClient.setQueryData<ConversationResponse>(['conversation', runId, step, attempt], (page) => withStreamed(page, seen));
    };
    // A reconnect gets the whole log again.
    source.addEventListener('open', () => { seen = []; });
    source.addEventListener('record', onRecord);
    source.addEventListener('done', () => source.close());
    return () => source.close();
  }, [openStream, ready, live, runId, step, attempt, queryClient]);
  return { query, records: query.data?.conversation?.records ?? [] };
}
