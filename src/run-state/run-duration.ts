import { durationWords } from '../platform/duration.js';
import { stoppedMs } from './stopped-ms.js';

/** A run's active time, start to end minus stopped time, as the report and the inspector show it. */
export function runDuration(startedAt: string | null, endedAt: string | null, statusRows: Parameters<typeof stoppedMs>[0]): string {
  if (startedAt === null || endedAt === null) return 'not finished (no end time recorded)';
  const end = Date.parse(endedAt);
  const ms = end - Date.parse(startedAt) - (Number.isFinite(end) ? stoppedMs(statusRows, end) : 0);
  if (!Number.isFinite(ms) || ms < 0) return 'unknown (the start and end times do not form a duration)';
  return durationWords(ms);
}
