import { ROUTE_REFUSED_RISK_TIERS_NEXT } from '../config/init-next.js';
import type { Ticket } from '../ports/ticket-source.js';
import { matchesAnyGlob } from '../write-scope/glob.js';

/** The flows a run can be recorded as. B is no longer routed, but old event logs hold it. */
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
  /** The ticket does not settle the files, so `validatePlan` has to check the tier of the plan's paths. */
  checkPlanTier: boolean;
}

/** A list may be absent: config comes from a user file. */
type RiskTiers = Readonly<Record<string, readonly string[] | undefined>>;

/** What the caller knows besides the ticket. */
export interface RouteContext {
  /** `--evidence` is attached, so a deployed-only signal does not stop a bug. */
  evidence?: boolean;
  /** `--mockup` is attached, so a UI change has its approved mockup. */
  mockup?: boolean;
  /** The ticket has an `approved` flow C run, so flow C is not asked for again, and it may name no path. */
  refined?: boolean;
  /** `factory refine`: a person asked for flow C, so every ticket gets it. */
  refine?: boolean;
}

/** FAC-254: a ticket that asks for several of these gets the lowest first, C -> D -> A/E. F, G and H stand alone. */
const STACK_ORDER: Partial<Record<FlowId, number>> = { C: 0, D: 1, A: 2, E: 2 };

const LABEL_FLOWS = new Map<string, FlowId>([
  ...FLOW_IDS.flatMap((flow): [string, FlowId][] => (flow === 'B' ? [] : [[`flow-${flow.toLowerCase()}`, flow]])),
  ['bug', 'E'],
  ['regression', 'E'],
  ['review', 'F'],
  ['chore', 'H'],
  ['spike', 'G'],
  ['contract', 'D'],
  ['refinement', 'C'],
]);

/** Table order is priority. Bare `bug`, `review`, `chore`, `lint`, `split` and `contract` are labels only. */
const KEYWORD_FLOWS: ReadonlyArray<readonly [string, FlowId]> = [
  ['refinement', 'C'],
  ['api contract', 'D'],
  ['regression', 'E'],
  ['pull request review', 'F'],
  ['spike', 'G'],
  ['prototype', 'G'],
  ['lint autofix', 'H'],
  ['dependency bump', 'H'],
];

/** FAC-126: a bug carrying one of these cannot be reproduced in the one local repo. */
const DEPLOYED_LABELS = ['needs-env', 'deployed-only', 'cross-repo'];
const DEPLOYED_PHRASES = ['only on staging', 'only in production', 'only when deployed', 'backend repo', 'needs the api change'];
// shortcut: only the three public hosts and `owner/repo`; add self-managed hosts or GitLab subgroups when a ticket uses them.
const REPO_URL = /\b(?:github\.com|gitlab\.com|bitbucket\.org)[/:]([\w.-]+\/[\w-]+(?:\.[\w-]+)*)/gi;
/** First path segments of those hosts that are not a repository owner. */
const NOT_OWNERS = /\/(?:user-attachments|orgs)\//;

/** H-3. The only files a chore may name and still be T0. */
const MANIFEST_FILES = ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock'];
/** "no new dependencies" asks for the opposite, so a negated mention is not a signal. */
const NOT_NEGATED = String.raw`(?<!\b(?:no|not|nothing|without|never) (?:[\w-]+ ){0,2})`;
const signalPattern = (source: string): RegExp => new RegExp(NOT_NEGATED + source);
/** A dotted version or `N.x`, then "to" or an arrow, then another version. Group 1 and 2 are the majors. */
const VERSION_CHANGE = /(?<![\w.])[\^~v]?(\d+)(?:\.(?:\d+|x))+(?:-[\w.]+)? ?(?:to|->|→|=>) ?(?:[\w./-]+@)?[\^~v]?(\d+)/g;
const MAJOR_WORDS = signalPattern(String.raw`\bmajor (?:version\b|bump\b|upgrade\b|update\b)`);
// shortcut: the router reads only the ticket, so an existing runtime package bumped without saying so passes; check the manifest when a chore gets through that way.
const RUNTIME_DEPENDENCY = signalPattern(String.raw`(?:\b(?:runtime|production) dependenc(?:y|ies)\b|\b(?:to|in|into|under) (?:the )?dependencies\b)`);
const NEW_PACKAGE = signalPattern(
  String.raw`(?:\bnew (?:(?:dev|npm) )?(?:package|dependency|devdependency|dependencies)|\b(?:add|adds|adding|install|installs|installing) (?:(?:a|an|the) )?(?:(?:dev|npm) )?(?:package|dependency|devdependency)|\b(?:add|adds|adding|install|installs|installing) [\w@/.-]+ (?:to|as) (?:a )?(?:devdependenc(?:y|ies)|dev dependenc(?:y|ies)))(?![\w-]|\.json)`,
);

// shortcut: a fixed phrase list, so criteria that are vague in other words pass; extend it when such a ticket gets through.
const VAGUE_PHRASES = [
  'tbd',
  'tbc',
  'to be decided',
  'to be defined',
  'to be confirmed',
  'user-friendly',
  'user friendly',
  'intuitive',
  'looks? good',
  'looks? nice',
  'looks? better',
  'works? well',
];
/** "Open questions: none" is not an open question. */
const OPEN_QUESTION = signalPattern(
  String.raw`\b(?:open|unresolved) (?:(?:product|ux|design|product/ux) )?questions?\b(?!\W*(?:none|n/a|no)\b)`,
);

const PATH_EXTENSION = /\.(?:ts|tsx|js|jsx|mjs|cjs|md|json|yaml|yml|css|scss|html|vue)$/;
const UI_EXTENSION = /\.(?:css|scss|html|vue)$/;
const SEGMENT = /^[A-Za-z0-9._-]+$/;

export const QUESTIONS =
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

/**
 * `loading/empty/error` and `and/or` look like a path. A folder that no list knows, such as `infra/terraform`, looks the same,
 * so this may only drop words when the plan's paths are checked later.
 */
const isSlashText = (path: string, tiers: Record<TierId, readonly string[]>): boolean =>
  !path.includes('.') && !TIER_IDS.some((id) => matchesAnyGlob(path, tiers[id]));

interface Classified {
  flow: FlowId;
  rule: string;
}

interface Tiered {
  tier: TierId;
  suffix: string;
}

/** The first hit, unless it stacks: then the hit that comes first in `STACK_ORDER`. */
function firstInStack(hits: readonly Classified[]): Classified | undefined {
  const [first] = hits;
  if (first === undefined || STACK_ORDER[first.flow] === undefined) return first;
  const rank = (hit: Classified): number => STACK_ORDER[hit.flow] ?? Infinity;
  return hits.reduce((best, hit) => (rank(hit) < rank(best) ? hit : best));
}

function classify(ticket: Ticket, text: string, refined: boolean): Classified {
  const wanted = (hit: Classified): boolean => !(refined && hit.flow === 'C');
  const labels = (ticket.labels ?? []).flatMap((candidate): Classified[] => {
    const label = candidate.trim().toLowerCase();
    const flow = LABEL_FLOWS.get(label);
    return flow === undefined ? [] : [{ flow, rule: `label:${label}` }];
  });
  const lower = text.toLowerCase();
  const keywords = KEYWORD_FLOWS.flatMap(([phrase, flow]): Classified[] =>
    hasPhrase(lower, phrase) ? [{ flow, rule: `keyword:${phrase}` }] : [],
  );
  return firstInStack(labels.filter(wanted)) ?? firstInStack(keywords.filter(wanted)) ?? { flow: 'A', rule: 'default:A' };
}

interface Refinement {
  rule: string;
  reason: string;
  next: string;
}

/** The command is the route when the ticket itself gives no flow C signal. */
const ASKED: Refinement = { rule: 'command:refine', reason: 'factory refine starts flow C.', next: 'Question the ticket.' };

/** Why the ticket needs flow C before it is built, or undefined. A bug fix restores a known look, so it needs no mockup. */
function refinementNeed(ticket: Ticket, text: string, { flow, rule }: Classified, uiWithoutMockup: boolean): Refinement | undefined {
  const refine = `Run factory refine ${ticket.key}`;
  const again = `then run factory plan ${ticket.key} again.`;
  if (flow === 'C') {
    return { rule, reason: `The ticket asks for refinement (${rule}).`, next: `${refine}. Or refine the ticket yourself and remove that label or word, ${again}` };
  }
  if (STACK_ORDER[flow] === undefined) return undefined;
  if (ticket.acceptanceCriteria.trim() === '') {
    return { rule: 'flow-c:empty-criteria', reason: 'The acceptance criteria are empty.', next: `${refine}. ${QUESTIONS}` };
  }
  // A quoted literal such as `TBD` is what the page shows, not a gap in the criteria.
  const criteria = ticket.acceptanceCriteria.toLowerCase().replace(/`[^`\n]*`/g, ' ');
  const vague = VAGUE_PHRASES.map((phrase) => new RegExp(`(?<![a-z0-9])${phrase}(?![a-z0-9])`).exec(criteria)?.[0]).find((hit) => hit !== undefined);
  if (vague !== undefined) {
    return {
      rule: `flow-c:vague:${vague}`,
      reason: `The acceptance criteria are vague (\`${vague}\`).`,
      next: `${refine}. Or make the acceptance criteria testable in the ticket, ${again}`,
    };
  }
  if (/\?[ \t]*$/m.test(criteria) || OPEN_QUESTION.test(text.toLowerCase().replace(/\s+/g, ' '))) {
    return { rule: 'flow-c:open-question', reason: 'The ticket has an open question.', next: `${refine}. Or answer the open question in the ticket, ${again}` };
  }
  if (uiWithoutMockup && flow !== 'E') {
    return {
      rule: 'flow-c:ui-without-mockup',
      reason: 'The ticket changes UI files and has no approved mockup.',
      next: `${refine}. Or attach the approved mockup with factory plan ${ticket.key} --mockup <file>.`,
    };
  }
  return undefined;
}

const hasPhrase = (lower: string, phrase: string): boolean => new RegExp(`(?<![a-z0-9])${phrase}(?![a-z0-9])`).test(lower);

interface Signal {
  /** The part of the rule name after `deployed-only:`. */
  id: string;
  /** How the reason names it. */
  named: string;
}

/** Labels first, then phrases, then repository links. */
function deployedSignal(ticket: Ticket, text: string): Signal | undefined {
  const label = (ticket.labels ?? []).map((candidate) => candidate.trim().toLowerCase()).find((l) => DEPLOYED_LABELS.includes(l));
  if (label !== undefined) return { id: `label:${label}`, named: `label \`${label}\`` };
  const lower = text.toLowerCase().replace(/\s+/g, ' ');
  const phrase = DEPLOYED_PHRASES.find((candidate) => hasPhrase(lower, candidate));
  if (phrase !== undefined) return { id: `phrase:${phrase}`, named: `phrase \`${phrase}\`` };
  const repos = new Set<string>();
  for (const [url, path = ''] of [text, ...(ticket.links ?? [])].join('\n').matchAll(REPO_URL)) {
    const repo = `${url.split(/[/:]/)[0]}/${path.replace(/\.git$/i, '')}`.toLowerCase();
    if (!NOT_OWNERS.test(repo)) repos.add(repo);
  }
  return repos.size > 1 ? { id: 'links:repos', named: `links to ${repos.size} repositories` } : undefined;
}

type ChoreSignal = 'major' | 'runtime' | 'new-package';

const CHORE_REASONS: Record<ChoreSignal, string> = {
  major: 'A major version bump is T2, so flow H refuses it.',
  runtime: 'A runtime dependency change is T2, so flow H refuses it.',
  'new-package': 'A new package is T2, so flow H refuses it.',
};

/** H-3. Backticks are dropped, so `dependencies` reads like the word. */
function choreSignal(text: string): ChoreSignal | undefined {
  const lower = text.toLowerCase().replace(/`/g, '').replace(/\s+/g, ' ');
  if (MAJOR_WORDS.test(lower) || [...lower.matchAll(VERSION_CHANGE)].some(([, from, to]) => from !== to)) return 'major';
  if (RUNTIME_DEPENDENCY.test(lower)) return 'runtime';
  return NEW_PACKAGE.test(lower) ? 'new-package' : undefined;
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

/** A chore that names nothing but the manifest and lockfiles is T0, although those paths are T2 for other flows. */
function choreTier(paths: readonly string[], tiers: Record<TierId, readonly string[]>): Tiered {
  return paths.every((path) => MANIFEST_FILES.includes(path)) ? { tier: 'T0', suffix: 'T0' } : tierOf(paths, tiers);
}

function decide(
  key: string,
  flow: FlowId,
  tier: TierId,
  clear: boolean,
  chore: ChoreSignal | undefined,
): Pick<RouteResult, 'decision' | 'reason' | 'next'> {
  if (!clear) return { decision: 'needs_human', reason: QUESTIONS, next: QUESTIONS };
  if (chore !== undefined) return refusal(CHORE_REASONS[chore], 'Handle this change by hand: flow H runs only patch or minor dev dependency bumps and lint autofixes.');
  if (flow === 'H' && tier === 'T1') return refusal('H runs only at T0.', 'Handle this change by hand, or narrow the ticket to T0 paths.');
  if (tier === 'T2') return refusal('Tier T2 is refused.', 'M2 accepts flow A or E at T0 or T1 only.');
  if ('DG'.includes(flow)) return refusal(`Flow ${flow} is refused.`, 'M2 does not run this flow.');
  if (flow === 'F') return refusal('Flow F is refused.', 'factory review <PR>');
  return { decision: 'accept', reason: `Flow ${flow} at ${tier}.`, next: `factory approve ${key}` };
}

const isComplete = (tiers: RiskTiers | undefined): tiers is RiskTiers & Record<TierId, readonly string[]> =>
  TIER_IDS.every((id) => Array.isArray(tiers?.[id]) && (tiers?.[id]?.length ?? 0) > 0);

/** Pure: the same input gives the same result. An accepted flow C is a ticket to refine, not to build. */
export function route(ticket: Ticket, riskTiers: RiskTiers | undefined, known: RouteContext = {}): RouteResult {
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
      checkPlanTier: false,
    };
  }
  const text = [ticket.summary, ticket.description, ticket.acceptanceCriteria].join('\n');
  const found = extractPaths(text);
  const paths = known.refined === true ? found.filter((path) => !isSlashText(path, riskTiers)) : found;
  const uiInvolvement = paths.some((path) => UI_EXTENSION.test(path)) ? 'ui' : 'none';
  // `factory refine` takes an epic, but nothing builds one.
  const epic = known.refine !== true && (ticket.labels ?? []).some((label) => label.trim().toLowerCase() === 'epic');
  const classified: Classified = epic ? { flow: 'A', rule: 'label:epic' } : classify(ticket, text, known.refined === true);
  // Before the empty-criteria and T2 checks: such a ticket often has no path, and the signal is the real blocker.
  const signal = classified.flow === 'E' && known.evidence !== true && known.refine !== true ? deployedSignal(ticket, text) : undefined;
  const refinement =
    epic || known.refined === true || signal !== undefined
      ? undefined
      : (refinementNeed(ticket, text, classified, uiInvolvement === 'ui' && known.mockup !== true) ?? (known.refine === true ? ASKED : undefined));
  const flow = refinement === undefined ? classified.flow : 'C';
  const rule = refinement?.rule ?? classified.rule;
  const chore = flow === 'H' ? choreSignal(text) : undefined;
  const { tier, suffix }: Tiered =
    chore !== undefined
      ? { tier: 'T2', suffix: `chore:${chore}` }
      : flow === 'H'
        ? choreTier(paths, riskTiers)
        : known.refined === true && paths.length === 0
          ? { tier: 'T1', suffix: 'refined' }
          : tierOf(paths, riskTiers);
  // Any tier: flow C writes only to the run folder, and a vague ticket often names no path.
  const decided =
    refinement !== undefined
      ? { decision: 'accept' as const, reason: refinement.reason, next: refinement.next }
      : epic
        ? refusal('Epics are not supported yet.', `Run factory plan on a ticket of the epic, or remove the epic label from ${ticket.key}.`)
        : decide(ticket.key, flow, tier, clear, chore);
  return {
    flow,
    tier,
    size: 'S',
    clarity,
    uiInvolvement,
    contractNeed: flow === 'D' ? 'contract' : 'none',
    ...(signal === undefined
      ? { rule: `${rule}+${chore === undefined ? 'tier:' : ''}${suffix}`, ...decided }
      : {
          rule: `deployed-only:${signal.id}`,
          decision: 'needs_human',
          reason: `This bug needs a deployed app or another repository (${signal.named}), which factory cannot reach.`,
          next: `Attach evidence with factory plan ${ticket.key} --replace --evidence <file>, or handle it by hand and run factory abandon ${ticket.key}.`,
        }),
    paths,
    // Flow H with no path is T0 and may name its manifests.
    checkPlanTier: known.refined === true && flow !== 'H' && (paths.length === 0 || paths.length < found.length),
  };
}
