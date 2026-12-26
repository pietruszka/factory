import { ROUTE_REFUSED_RISK_TIERS_NEXT } from '../config/init-next.js';
import type { Ticket } from '../ports/ticket-source.js';
import { matchesAnyGlob } from '../write-scope/glob.js';

export const FLOW_IDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
type FlowId = (typeof FLOW_IDS)[number];
export const TIER_IDS = ['T0', 'T1', 'T2'] as const;
type TierId = (typeof TIER_IDS)[number];

export interface RouteResult {
  flow: FlowId;
  tier: TierId;
  size: 'S';
  clarity: 'clear' | 'vague';
  uiInvolvement: 'none' | 'ui';
  contractNeed: 'none' | 'contract';
  rule: string;
  decision: 'accept' | 'refused' | 'needs_human';
  reason: string;
  next: string;
  paths: readonly string[];
}

/** A list may be absent: config comes from a user file. */
type RiskTiers = Readonly<Record<string, readonly string[] | undefined>>;

const LABEL_FLOWS = new Map<string, FlowId>([
  ...FLOW_IDS.map((flow): [string, FlowId] => [`flow-${flow.toLowerCase()}`, flow]),
  ['bug', 'E'],
  ['regression', 'E'],
  ['review', 'F'],
  ['chore', 'H'],
  ['spike', 'G'],
  ['contract', 'D'],
  ['refinement', 'C'],
  ['epic', 'B'],
]);

/** Table order is priority. Bare `bug`, `review`, `chore`, `lint`, `split` and `contract` are labels only. */
const KEYWORD_FLOWS: ReadonlyArray<readonly [string, FlowId]> = [
  ['large story', 'B'],
  ['parallel worktrees', 'B'],
  ['refinement', 'C'],
  ['api contract', 'D'],
  ['regression', 'E'],
  ['pull request review', 'F'],
  ['spike', 'G'],
  ['prototype', 'G'],
  ['lint autofix', 'H'],
  ['dependency bump', 'H'],
];

const PATH_EXTENSION = /\.(?:ts|tsx|js|jsx|mjs|cjs|md|json|yaml|yml|css|scss|html|vue)$/;
const UI_EXTENSION = /\.(?:css|scss|html|vue)$/;
const SEGMENT = /^[A-Za-z0-9._-]+$/;

const QUESTIONS =
  'Acceptance criteria are empty. Ask: What should be true when this ticket is done? Which existing behaviour must stay the same? How can a tester see that it worked, without reading the diff?';

function toPath(raw: string, bare: boolean): string | undefined {
  const token = (bare ? raw.replace(/[.,:;)\]]+$/, '') : raw).replace(/^\.\//, '');
  const segments = token.split('/');
  const valid =
    token !== '' &&
    !token.startsWith('/') &&
    !/[\\:@]/.test(token) &&
    segments.every((segment) => segment !== '.' && segment !== '..' && SEGMENT.test(segment));
  return valid && (segments.length > 1 || PATH_EXTENSION.test(token)) ? token : undefined;
}

/** Backtick spans first, then bare words. Labels are not read. Existence is not checked. */
function extractPaths(text: string): string[] {
  const spans = text.match(/`[^`\n]*`/g) ?? [];
  const bare = text.replace(/`[^`\n]*`/g, ' ').split(/\s+/);
  const found = [
    ...spans.map((span) => toPath(span.slice(1, -1), false)),
    ...bare.map((word) => toPath(word, true)),
  ].filter((path): path is string => path !== undefined);
  return [...new Set(found)];
}

interface Classified {
  flow: FlowId;
  rule: string;
}

interface Tiered {
  tier: TierId;
  suffix: string;
}

function classify(ticket: Ticket, text: string): Classified {
  const label = (ticket.labels ?? []).map((candidate) => candidate.trim().toLowerCase()).find((l) => LABEL_FLOWS.has(l));
  if (label !== undefined) {
    return { flow: LABEL_FLOWS.get(label) ?? 'A', rule: `label:${label}` };
  }
  const lower = text.toLowerCase();
  const hit = KEYWORD_FLOWS.find(([phrase]) => new RegExp(`(?<![a-z0-9])${phrase}(?![a-z0-9])`).test(lower));
  return hit === undefined ? { flow: 'A', rule: 'default:A' } : { flow: hit[1], rule: `keyword:${hit[0]}` };
}

/** Highest tier wins (T2 > T1 > T0). A path no list matches, and no path at all, is T2. */
function tierOf(paths: readonly string[], tiers: Record<TierId, readonly string[]>): Tiered {
  const matched = paths.map((path) => (['T2', 'T1', 'T0'] as const).find((id) => matchesAnyGlob(path, tiers[id])));
  if (matched.includes('T2')) return { tier: 'T2', suffix: 'T2' };
  if (matched.length === 0 || matched.includes(undefined)) return { tier: 'T2', suffix: 'unmatched' };
  const tier = matched.includes('T1') ? 'T1' : 'T0';
  return { tier, suffix: tier };
}

const refusal = (reason: string, next: string) => ({ decision: 'refused' as const, reason, next });

function decide(key: string, flow: FlowId, tier: TierId, clear: boolean): Pick<RouteResult, 'decision' | 'reason' | 'next'> {
  if (!clear) return { decision: 'needs_human', reason: QUESTIONS, next: QUESTIONS };
  if (tier === 'T2') return refusal('Tier T2 is refused.', 'M2 accepts flow A or E at T0 or T1 only.');
  if ('BCDG'.includes(flow)) return refusal(`Flow ${flow} is refused.`, 'M2 does not run this flow.');
  if (flow === 'F') return refusal('Flow F is refused.', 'factory review <PR>');
  if (flow === 'H') {
    const only = tier === 'T1' ? ' H runs only at T0.' : '';
    return refusal(`Flow H is not available yet.${only}`, 'This flow is not available yet.');
  }
  return { decision: 'accept', reason: `Flow ${flow} at ${tier}.`, next: `factory approve ${key}` };
}

const isComplete = (tiers: RiskTiers | undefined): tiers is RiskTiers & Record<TierId, readonly string[]> =>
  TIER_IDS.every((id) => Array.isArray(tiers?.[id]) && (tiers?.[id]?.length ?? 0) > 0);

/** Pure: the same ticket and tier lists give the same result. */
export function route(ticket: Ticket, riskTiers: RiskTiers | undefined): RouteResult {
  const clear = ticket.acceptanceCriteria.trim() !== '';
  const clarity = clear ? 'clear' : 'vague';
  if (!isComplete(riskTiers)) {
    return {
      flow: 'A',
      tier: 'T2',
      size: 'S',
      clarity,
      uiInvolvement: 'none',
      contractNeed: 'none',
      rule: 'risk_tiers_missing',
      ...refusal('risk_tiers is empty or missing. T0, T1 and T2 must each be a non-empty list.', ROUTE_REFUSED_RISK_TIERS_NEXT),
      paths: [],
    };
  }
  const text = [ticket.summary, ticket.description, ticket.acceptanceCriteria].join('\n');
  const paths = extractPaths(text);
  const { flow, rule } = classify(ticket, text);
  const { tier, suffix } = tierOf(paths, riskTiers);
  return {
    flow,
    tier,
    size: 'S',
    clarity,
    uiInvolvement: paths.some((path) => UI_EXTENSION.test(path)) ? 'ui' : 'none',
    contractNeed: flow === 'D' ? 'contract' : 'none',
    rule: `${rule}+tier:${suffix}`,
    ...decide(ticket.key, flow, tier, clear),
    paths,
  };
}
