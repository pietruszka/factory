import { matchesAnyGlob } from '../write-scope/glob.js';

interface ShadowRow {
  item: string;
  ok: boolean;
  note: string;
}

interface ShadowCheckInput {
  valid: boolean;
  criteriaCovered: boolean;
  allowedPaths: readonly string[];
  blockingQuestions: readonly string[];
  runTier: string;
  riskTiers: Readonly<Record<string, readonly string[]>>;
}

interface ShadowVerdict {
  wouldApprove: boolean;
  rows: readonly ShadowRow[];
}

const TIER_RANK = new Map([
  ['T0', 0],
  ['T1', 1],
  ['T2', 2],
]);

/** The highest tier whose globs match the entry (same order as the router); no match is T2. */
export function pathTier(entry: string, riskTiers: ShadowCheckInput['riskTiers']): string {
  return ['T2', 'T1', 'T0'].find((id) => matchesAnyGlob(entry, riskTiers[id] ?? [])) ?? 'T2';
}

function tierRow(input: ShadowCheckInput): ShadowRow {
  const runRank = TIER_RANK.get(input.runTier);
  if (runRank === undefined) return { item: 'paths_in_tier', ok: false, note: 'tier was not recorded' };
  for (const entry of input.allowedPaths) {
    const tier = pathTier(entry, input.riskTiers);
    if ((TIER_RANK.get(tier) ?? 2) > runRank) {
      return { item: 'paths_in_tier', ok: false, note: `${entry} is ${tier}, above ${input.runTier}` };
    }
  }
  return { item: 'paths_in_tier', ok: true, note: 'within tier' };
}

/** What a person would be told about a plan that is valid enough to wait for approval. It never approves or blocks. */
export function evaluateShadowVerdict(input: ShadowCheckInput): ShadowVerdict {
  const question = input.blockingQuestions[0];
  const rows: ShadowRow[] = [
    { item: 'front_matter', ok: input.valid, note: input.valid ? 'valid' : 'invalid' },
    {
      item: 'ac_map',
      ok: input.criteriaCovered,
      note: input.criteriaCovered ? 'complete' : 'a criterion has no check',
    },
    tierRow(input),
    { item: 'blocking_questions', ok: question === undefined, note: question ?? 'none' },
  ];
  return { wouldApprove: rows.every((row) => row.ok), rows };
}
