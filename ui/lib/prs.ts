import type { DetailRun } from '../hooks/use-run-detail';

/** The pull requests of a run: one for each plan part, or the only one. */
export function runPrs(run: Pick<DetailRun, 'parts' | 'pr'>): NonNullable<DetailRun['pr']>[] {
  const ofParts = run.parts.flatMap((part) => part.pr ?? []);
  return ofParts.length > 0 || run.pr === null ? ofParts : [run.pr];
}

/** How many of them factory knows are merged. */
export const mergedCount = (run: Pick<DetailRun, 'parts' | 'pr'>): number =>
  runPrs(run).filter((pr) => pr.merged_at !== undefined).length;
