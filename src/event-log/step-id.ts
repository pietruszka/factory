/** A step name, built and read in one place. No imports: the inspector page loads this file too. */

const ROLES = {
  plan: 'planner',
  grill: 'planner',
  mockup: 'planner',
  write_tests: 'builder',
  write_repro: 'builder',
  build: 'builder',
  fix: 'builder',
  'verify-fix': 'builder',
  'review-fix': 'builder',
  review: 'reviewer',
  filter: 'reviewer',
  explore: 'explorer',
} as const;

export type StepKind = keyof typeof ROLES;

export interface StepId {
  kind: StepKind;
  role: (typeof ROLES)[StepKind];
  /** The `2` of `fix-2`, `grill-v2` and `mockup-v2`. 1 for a name without a number. */
  round: number;
  /** The `1` of `mockup-v2-fix1`, otherwise 0. */
  redraw: number;
  /** The `3` of `p3-build`. Absent for a plan with one part. */
  part?: number;
}

/** The name of a step or check of one plan part: `p3-build`. The name itself when there is no part. */
export function inPart(name: string, part: { part: number } | undefined): string {
  return part === undefined ? name : `p${part.part}-${name}`;
}

/** The stored name. `redraw` belongs to a mockup only. */
export function stepName(kind: StepKind, round = 1, redraw = 0): string {
  switch (kind) {
    case 'fix':
    case 'verify-fix':
    case 'review-fix':
    case 'review':
    case 'filter':
    case 'explore':
      return `${kind}-${round}`;
    case 'grill':
      return round === 1 ? kind : `${kind}-v${round}`;
    case 'mockup':
      return redraw === 0 ? `${kind}-v${round}` : `${kind}-v${round}-fix${redraw}`;
    default:
      return kind;
  }
}

const NUMBERED = /^(.*?)(?:-v?([1-9]\d*)(?:-fix([1-9]\d*))?)?$/;

const PART = /^p([1-9]\d*)-(.+)$/;

/** Undefined for a name `stepName` and `inPart` cannot build. */
export function parseStepName(name: string): StepId | undefined {
  const [, part, own] = PART.exec(name) ?? [];
  if (part !== undefined && own !== undefined) {
    const id = parseStepName(own);
    return id === undefined || id.part !== undefined ? undefined : { ...id, part: Number(part) };
  }
  const [, kind = '', round = '1', redraw = '0'] = NUMBERED.exec(name) ?? [];
  if (!Object.hasOwn(ROLES, kind)) return undefined;
  // SAFETY: the line above proves `kind` is a key of ROLES.
  const known = kind as StepKind;
  const id = { kind: known, role: ROLES[known], round: Number(round), redraw: Number(redraw) };
  return stepName(known, id.round, id.redraw) === name ? id : undefined;
}

/** A builder step whose page shows its diff. `write_tests` has a page of its own. */
export function changesCode(name: string): boolean {
  const id = parseStepName(name);
  return id?.role === 'builder' && id.kind !== 'write_tests';
}
