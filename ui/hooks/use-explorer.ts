import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { z } from 'zod';

import { POLL_OPTIONS, request, runUrl } from './request';
import { usePollInterval } from './use-poll-interval';

const fileSchema = z.object({ path: z.string(), bytes: z.number().nullable() });

const explorerSchema = z.object({
  schema_version: z.literal(1),
  explorer: z.object({
    state: z.enum(['running', 'finished', 'limit', 'skipped', 'login', 'failed', 'outdated']),
    skipped: z.string().nullable(),
    next: z.string().nullable(),
    url: z.string().nullable(),
    criteria: z.array(z.object({
      ac: z.number(),
      text: z.string(),
      verdict: z.enum(['seen', 'not seen', 'broken', 'not checkable']).nullable(),
      note: z.string(),
      own: z.boolean(),
    })),
    progress: z.enum(['ok', 'missing', 'invalid', 'none']),
    check: z.object({
      limits: z.object({ rounds: z.number(), minutes: z.number(), usd: z.number() }),
      model_calls: z.number(),
      duration_ms: z.number(),
      cost_usd: z.number().nullable(),
      limit_hit: z.enum(['rounds', 'minutes', 'usd']).nullable(),
      login_url: z.string().nullable(),
    }).nullable(),
    steps_file: fileSchema.nullable(),
    attempts: z.array(z.object({
      attempt: z.number(),
      status: z.string(),
      exit_reason: z.string().nullable(),
      failure: z.string().nullable(),
      no_video: z.enum(['ffmpeg not installed', 'video not saved']).nullable(),
      video: fileSchema.extend({ url: z.string() }).nullable(),
      trace: fileSchema.nullable(),
    })),
    actions: z.array(z.object({
      attempt: z.number(),
      round: z.number(),
      title: z.string().optional(),
      action: z.string(),
      target: z.string().optional(),
      result: z.string(),
      at_ms: z.number().nullable(),
    })),
  }).nullable(),
});

export type ExplorerBody = NonNullable<z.infer<typeof explorerSchema>['explorer']>;
export type ExplorerAttempt = ExplorerBody['attempts'][number];

/**
 * Polls while the explorer works or can still start (`runLive`), and while a person logs in, because the resume starts
 * in a terminal. A change is read again from the run too, because a stopped run is not polled.
 */
export function useExplorer(runId: string, runLive: boolean) {
  const interval = usePollInterval();
  const client = useQueryClient();
  const explorer = useQuery({
    queryKey: ['explorer', runId],
    refetchInterval: (query) => {
      const state = query.state.data?.explorer?.state;
      return (state === undefined ? runLive : ['running', 'login', 'outdated'].includes(state)) ? interval : false;
    },
    ...POLL_OPTIONS,
    queryFn: () => request('explorer', runUrl(runId, 'explorer'), explorerSchema),
  });
  const body = explorer.data?.explorer;
  const progress = body == null ? null : `${body.state} ${body.attempts.map(({ status }) => status).join(' ')}`;
  useEffect(() => {
    if (progress !== null) void client.invalidateQueries({ queryKey: ['run', runId] });
  }, [client, runId, progress]);
  return explorer;
}
