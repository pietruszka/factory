export type Lane = 'router' | 'planner' | 'builder' | 'gates' | 'verifiers' | 'reviewer';

export function laneOf(row: {
  type?: string | null;
  role?: string | null;
  kind?: string | null;
}): Lane | null {
  if (row.type === 'route' || row.type === 'draft_pr') return 'router';
  if (row.type === 'gate') return 'gates';
  if (row.type === 'verifier') return 'verifiers';
  if (row.type === 'review' || row.type === 'review_filter' || row.type === 'explorer') return 'reviewer';
  if (row.type === 'loop') {
    if (row.kind === 'revision') return 'planner';
    if (row.kind === 'review') return 'reviewer';
    if (row.kind === 'fix') return 'builder';
    if (row.kind === 'verify_fail') return 'verifiers';
    return null;
  }
  if (row.role === 'planner') return 'planner';
  if (row.role === 'builder') return 'builder';
  if (row.role === 'reviewer' || row.role === 'filter' || row.role === 'explorer') return 'reviewer';
  if (row.role === 'verifier') return 'verifiers';
  return null;
}
