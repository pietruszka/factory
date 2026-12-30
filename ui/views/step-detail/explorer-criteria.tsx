import type { ReactNode } from 'react';

import { EditorLink } from '../../components/editor-link';
import { EmptyPanel } from '../../components/empty-state';
import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import type { ExplorerBody } from '../../hooks/use-explorer';
import { StepsJson } from './explorer-files';
import { acChip, criterionCard, criterionCards, criterionHead, criterionItem, criterionNote, criterionRaw, criterionText, emptyBox, emptyBoxTitle, explorePlain, groupHead, groupTitle, note, noteKey, openPill } from './step-detail.css';

type Criterion = ExplorerBody['criteria'][number];
type Verdict = NonNullable<Criterion['verdict']>;

const VERDICTS: Record<Verdict, string> = { seen: 'ok', broken: 'attention', 'not seen': 'amber', 'not checkable': 'neutral' };

interface Groups {
  /** The heading over the verdicts of the explorer, and the one over the criteria that have none. */
  own: string;
  ownAbout: ReactNode;
  open: string;
  openAbout: string;
  tone: 'amber' | 'attention' | 'neutral';
  pill: string;
  /** The word after their number in the summary. */
  count: string;
  why: string;
}

const NOT_YET: Groups = { own: 'CHECKED SO FAR', ownAbout: <>saved in <StepsJson /></>, open: 'NOT CHECKED YET', openAbout: 'no verdict yet', tone: 'neutral', pill: 'not checked yet', count: 'not checked yet', why: 'The explorer has given no verdict for this criterion yet.' };

const GROUPS: Record<Exclude<ExplorerBody['state'], 'finished'>, Groups> = {
  running: NOT_YET,
  outdated: NOT_YET,
  limit: { own: 'CHECKED BEFORE LIMIT', ownAbout: 'observed in the running app', open: 'NOT CHECKED \u00b7 LIMIT REACHED', openAbout: 'stored by Factory, not a verdict of the explorer', tone: 'amber', pill: 'not checked \u00b7 limit', count: 'not checked (limit reached)', why: 'The limit stopped the explorer before it gave a verdict for this criterion.' },
  skipped: { own: 'CHECKED BEFORE THE SKIP', ownAbout: <>kept from <StepsJson /></>, open: 'SKIPPED', openAbout: 'not a verdict of the explorer', tone: 'neutral', pill: 'skipped', count: 'skipped', why: '' },
  login: { own: 'CHECKED BEFORE LOGIN', ownAbout: 'kept across resume', open: 'PENDING LOGIN', openAbout: 'no explorer event written yet', tone: 'amber', pill: 'pending \u00b7 login', count: 'pending login', why: 'Still open when the explorer asked for a login. It is checked after the resume.' },
  failed: { own: 'SAVED BEFORE FAILURE', ownAbout: <>kept in <StepsJson /> for the resume</>, open: 'UNVERIFIED', openAbout: 'the explorer stopped before a verdict', tone: 'attention', pill: 'unverified', count: 'unverified', why: 'The explorer stopped before it gave a verdict for this criterion.' },
};

/** A source file such as `src/todo.ts`, with a folder and an extension. Not a part of an address. */
const SOURCE_FILE = /(?<![\w/.:-])((?:[\w.@-]+\/)+[\w.@-]*\.[A-Za-z]\w*)/;

/** The text of a criterion, whose source files open from the worktree of the run. */
function CriterionText({ text }: { text: string }) {
  // A split on one group puts the files at the odd places.
  return text.split(SOURCE_FILE).map((part, index) => (index % 2 === 0 ? part : <EditorLink key={index} root="worktree" path={part}>{part}</EditorLink>));
}

function Card({ criterion: { ac, text, verdict, note: said, own }, open }: { criterion: Criterion; open?: Groups }) {
  const id = `step-detail.explorer.criterion.${ac}`;
  const why = said === '' || open?.why !== '' ? open?.why ?? said : said;
  return (
    <li className={criterionItem} data-state={own ? undefined : 'open'} data-variant={open?.tone} data-testid={id}>
      <Panel radius="table" className={criterionCard}>
        <p className={criterionHead}>
          <span className={acChip}>{`AC-${ac}`}</span>
          {open === undefined && verdict !== null
            ? <StatusBadge tone={VERDICTS[verdict]} size="log" dot={false} testId={`${id}.verdict`}>{verdict}</StatusBadge>
            : <span className={openPill} data-variant={open?.tone} data-testid={`${id}.verdict`}>{open === undefined ? 'no verdict' : open === GROUPS.skipped ? verdict ?? open.pill : open.pill}</span>}
          <span className={criterionText}>{text === '' ? 'The text of this criterion is not in the run folder.' : <CriterionText text={text} />}</span>
          {open === undefined || verdict === null || open === GROUPS.skipped ? null : <span className={criterionRaw} data-testid={`${id}.stored`}>{`${verdict}: ${said}`}</span>}
        </p>
        {why === '' ? null : <p className={criterionNote}><span className={noteKey}>NOTE</span><span data-testid={`${id}.note`}>{why}</span></p>}
      </Panel>
    </li>
  );
}

function summaryOf({ state, criteria }: ExplorerBody): string {
  const counts = (['seen', 'broken', 'not seen', 'not checkable'] as const).flatMap((verdict) => {
    const count = criteria.filter((item) => item.own && item.verdict === verdict).length;
    return count === 0 ? [] : [`${count} ${verdict}`];
  });
  const open = criteria.filter(({ own }) => !own).length;
  const left = open === 0 ? [] : [`${open} ${state === 'finished' ? 'without a verdict' : GROUPS[state].count}`];
  return [criteria.length === 1 ? '1 criterion' : `${criteria.length} criteria`, ...counts, ...left].join(' \u00b7 ');
}

export function ExplorerCriteria({ explorer }: { explorer: ExplorerBody }) {
  const { state, criteria, progress, skipped } = explorer;
  const id = 'step-detail.explorer.criteria';
  // A run that was skipped before the start has no verdicts at all.
  const none = state === 'skipped' && progress === 'none';
  const own = criteria.filter((item) => item.own);
  const open = criteria.filter((item) => !item.own);
  const groups = state === 'finished' ? null : GROUPS[state];
  return (
    <section className={explorePlain}>
      <SectionHeader title="Acceptance criteria" variant="step"><p className={note} data-testid={`${id}.summary`}>{none ? '0 verdicts \u00b7 skipped' : summaryOf(explorer)}</p></SectionHeader>
      {none ? (
        <Panel className={emptyBox}>
          <p className={emptyBoxTitle} data-testid={`${id}.empty`}>No explorer verdicts recorded</p>
          <p className={note}>{`skipped: \u201c${skipped ?? ''}\u201d`}</p>
        </Panel>
      ) : criteria.length === 0 ? (
        <EmptyPanel title="No criteria found" why="The plan of this run is not in the run folder." testId={`${id}.empty`} />
      ) : (
        <Panel className={criterionCards}>
          {groups === null ? <ul>{criteria.map((item) => <Card key={item.ac} criterion={item} />)}</ul> : (
            <>
              {own.length === 0 ? null : (
                <section data-testid={`${id}.own`}>
                  <div className={groupHead}><h3 className={groupTitle}>{`${groups.own} \u00b7 ${own.length}`}</h3><p className={note}>{groups.ownAbout}</p></div>
                  <ul>{own.map((item) => <Card key={item.ac} criterion={item} />)}</ul>
                </section>
              )}
              {open.length === 0 ? null : (
                <section data-testid={`${id}.open`}>
                  <div className={groupHead}><h3 className={groupTitle} data-variant={groups.tone}>{`${groups.open} \u00b7 ${open.length}`}</h3><p className={note}>{groups.openAbout}</p></div>
                  <ul>{open.map((item) => <Card key={item.ac} criterion={item} open={groups} />)}</ul>
                </section>
              )}
            </>
          )}
        </Panel>
      )}
    </section>
  );
}
