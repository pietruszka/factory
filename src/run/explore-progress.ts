import { readFileSync } from 'node:fs';

import { z } from 'zod';

import { EXPLORER_VERDICTS } from '../event-log/payloads.js';

export const verdictSchema = z.strictObject({ ac: z.int(), verdict: z.enum(EXPLORER_VERDICTS), note: z.string() });

/** Only in events from before a limit paused the run. */
export const LIMIT_REACHED = { verdict: 'not seen', note: 'limit reached' } as const;
/** What a criterion without a verdict of the explorer gets in the `explorer` event. */
export const SKIPPED = { verdict: 'not checkable', note: 'skipped by --skip-explorer' } as const;

export const NO_FFMPEG = 'ffmpeg not installed';
export const VIDEO_NOT_SAVED = 'video not saved';

const checkSchema = z.strictObject({
  /** The limits that were used. */
  limits: z.strictObject({ rounds: z.number(), minutes: z.number(), usd: z.number() }),
  model_calls: z.int(),
  duration_ms: z.number(),
  /** Null when a call reported nothing that can be priced. */
  cost_usd: z.number().nullable(),
  /** The limit that stopped the check. */
  limit_hit: z.enum(['rounds', 'minutes', 'usd']).nullable(),
  /** The page a person must log in on, without its query. */
  login_url: z.string().nullable(),
});

/** Files are relative to `runs/<runId>/`, and null when missing. */
const recordingSchema = z.strictObject({
  attempt: z.int(),
  video: z.string().nullable(),
  trace: z.string().nullable(),
  video_started_at: z.string().nullable(),
  no_video: z.enum([NO_FFMPEG, VIDEO_NOT_SAVED]).nullable(),
  failure: z.string().nullable(),
});

/** `explore/steps.json`. Round 0 opens the start page, and round n is what the reply to `...-round-<n>.md` asked for. */
const progressSchema = z.strictObject({
  actions: z.array(z.strictObject({
    attempt: z.int(),
    round: z.int(),
    /** What the model said that its round tries. Missing when it said nothing. */
    title: z.string().optional(),
    action: z.string(),
    /** The element behind the ref in `action`, such as `button "Delete"`. Missing when the page did not name it. */
    target: z.string().optional(),
    result: z.string(),
    /** From the start of the attempt's video to the start of the action. Null when that attempt has no video. */
    at_ms: z.int().min(0).nullable(),
  })),
  verdicts: z.array(verdictSchema),
  recordings: z.array(recordingSchema),
  /** The last command that ran the explorer. A resume starts with fresh limits. */
  check: checkSchema,
});

export type ExploreCheck = z.infer<typeof checkSchema>;
export type ExploreRecording = z.infer<typeof recordingSchema>;
export type ExploreProgress = z.infer<typeof progressSchema>;

/** Undefined when the file is missing or damaged. */
export function readExploreProgress(path: string): ExploreProgress | undefined {
  try {
    return progressSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return undefined;
  }
}
