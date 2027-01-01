/** A stretch of the video in which something happens, in seconds of the file. */
interface Part { from: number; to: number }

// shortcut: steps.json has no end time of an action, so a page that loads for longer is cut until the next action. Upgrade when that hides something.
const AFTER_S = 2;
/** A shorter wait than this is played, because a jump would be more confusing. */
const SHORT_S = 1;

/** The place in the video, in seconds, that shows an action happen: just before it starts. */
const leadIn = (atMs: number): number => Math.max(0, atMs / 1000 - 0.5);

/**
 * Where each action begins on the page: at its lead-in, or halfway from the action before when that is later. So an
 * action that follows fast does not take the picture of the one before it.
 */
export const startsOf = (atMs: readonly number[]): number[] =>
  atMs.map((at, index) => Math.max(leadIn(at), (at + (atMs[index - 1] ?? -at)) / 2000));

/** The parts of a video around its actions. Between them the page stands still while the model thinks. */
export function partsOf(atMs: readonly number[], length: number | null): Part[] {
  const end = length ?? Infinity;
  const parts: Part[] = [];
  for (const at of atMs) {
    const from = leadIn(at);
    const to = Math.max(from, Math.min(end, at / 1000 + AFTER_S));
    const last = parts.at(-1);
    if (last !== undefined && from - last.to < SHORT_S) last.to = Math.max(last.to, to);
    else parts.push({ from, to });
  }
  return parts.length === 0 ? [{ from: 0, to: end }] : parts;
}

/** Where a place in the file is once the waits are cut out. */
export const shownAt = (parts: readonly Part[], seconds: number): number =>
  parts.reduce((sum, { from, to }) => sum + Math.max(0, Math.min(seconds, to) - from), 0);

/** The reverse of `shownAt`. Where two parts meet, it is the start of the later one. */
export function fileAt(parts: readonly Part[], shown: number): number {
  let rest = shown;
  for (const [index, { from, to }] of parts.entries()) {
    // Sums of seconds are not exact, so a millisecond decides.
    if (rest < to - from - 0.001 || index === parts.length - 1) return Math.min(to, from + rest);
    rest -= to - from;
  }
  return 0;
}
