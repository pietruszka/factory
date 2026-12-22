import { DASH } from '../../format';

/** The viewer's zone. Tests spy this so a fixture instant stays a fixed clock. */
export function viewerZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** `HH:MM:SS` in `zone` (default the viewer), 24-hour. Unparsable input is an en dash. */
export function localClock(iso: string | null, zone: string = viewerZone()): string {
  if (iso === null || iso === '') return DASH;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return DASH;
  const parts = new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZone: zone,
  }).formatToParts(date);
  const hour = parts.find((part) => part.type === 'hour')?.value;
  const minute = parts.find((part) => part.type === 'minute')?.value;
  const second = parts.find((part) => part.type === 'second')?.value;
  if (hour === undefined || minute === undefined || second === undefined) return DASH;
  return `${hour}:${minute}:${second}`;
}
