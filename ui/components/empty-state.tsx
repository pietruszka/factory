import { useDeferredValue, useState, ViewTransition, type ReactNode } from 'react';

import stillSvg from '../../design/automaton/loading/conveyor-loading.svg?raw';
import loopSvg from '../../design/automaton/loading/conveyor-loading-animated.svg?raw';
import { useIntro } from '../hooks/use-intro';
import { conveyor, emptyMark, emptyPanel, emptyTitle, emptyWhy, errorLine, gate, leaving, loadingLine, loadingView, scanLine } from './empty-state.css';

// The design files carry an opaque canvas and wide margins. The page needs neither.
function toUri(svg: string): string {
  const bare = svg.replace(/<g id="background">.*?<\/g>/s, '').replace('viewBox="0 0 1280 720"', 'viewBox="80 155 1120 395"')
    .replace('width="1280" height="720"', 'width="1120" height="395"');
  return `data:image/svg+xml,${encodeURIComponent(bare)}`;
}

const still = toUri(stillSvg);
// The design loop is 4 s. The page plays it in 1 s.
const loop = toUri(loopSvg.replaceAll('dur="4.0s"', 'dur="1s"'));

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

export function QueryState({
  testId,
  error,
  quiet,
  children,
}: {
  testId?: string;
  error?: boolean;
  quiet?: boolean;
  children: ReactNode;
}) {
  if (error === true) return <p className={errorLine} data-testid={testId}>{children}</p>;
  if (quiet === true) return <p className={loadingLine} role="status">{children}</p>;
  return (
    <div className={loadingView} data-testid={testId}>
      <img className={conveyor} src={prefersReducedMotion() ? still : loop} alt="" data-testid="app.loading.conveyor" />
      <p className={loadingLine} role="status">{children}</p>
    </div>
  );
}

/**
 * The loading view until `query` has data (and `ready` holds), or the error when it failed with nothing loaded.
 * Then `children`. The conveyor and the Gate Scan Handoff are for the first screen after a page load only.
 * Every later wait is a plain status line, and its page appears with no effect.
 */
export function QueryGate<Data>({ query, what, testId, ready = true, children }: {
  query: { isError: boolean; data: Data | undefined };
  what: string;
  testId: string;
  ready?: boolean;
  children?: (data: Data) => ReactNode;
}) {
  const data = ready ? query.data : undefined;
  // A query result is not a React transition. The deferred flag is, so <ViewTransition> sees the swap.
  const revealed = useDeferredValue(data !== undefined);
  const intro = useIntro();
  const [effect, setEffect] = useState(() => data === undefined && !intro.played());
  const [swept, setSwept] = useState(false);
  const page = data !== undefined && (revealed || !effect) && children !== undefined ? () => children(data) : null;
  const shown = page !== null;
  // Marked in render so that a gate inside this page, such as the events tab, already sees it.
  if (shown) intro.done();
  // The same gate waiting again, on another step or run.
  if (!shown && swept) {
    setSwept(false);
    setEffect(false);
  }
  // A failed later poll keeps `data`, so it is not an error here.
  if (query.isError && query.data === undefined) return <QueryState error testId={testId}>could not load {what}</QueryState>;
  return (
    <>
      {/* The same node before and during the sweep, so the conveyor keeps moving. A view transition would freeze it. */}
      {!shown || (effect && !swept) ? (
        <div key="loading" className={shown ? leaving : undefined} aria-hidden={shown || undefined} data-testid={shown ? 'app.loading.leaving' : undefined} onAnimationEnd={() => setSwept(true)}>
          <QueryState quiet={!effect}>loading {what}...</QueryState>
        </div>
      ) : null}
      {page !== null ? (
        <ViewTransition key="page" enter={effect ? 'gate-in' : 'none'} default="none">
          <div>{page()}</div>
        </ViewTransition>
      ) : null}
      {shown && effect && !prefersReducedMotion() ? (
        <ViewTransition enter="gate-line" default="none">
          <div className={`${gate} ${scanLine}`} aria-hidden="true" data-testid="app.loading.sweep" />
        </ViewTransition>
      ) : null}
    </>
  );
}

/** Says why a block has nothing to show. `children` is an optional action under the reason. */
export function EmptyPanel({ title, why, as = 'p', testId, titleTestId, whyTestId, className, children }: {
  title: string;
  why: string;
  as?: 'h2' | 'p';
  testId?: string;
  titleTestId?: string;
  whyTestId?: string;
  className?: string;
  children?: ReactNode;
}) {
  const Title = as;
  return (
    <div className={className === undefined ? emptyPanel : `${emptyPanel} ${className}`} data-testid={testId}>
      <span className={emptyMark} aria-hidden="true">∅</span>
      <Title className={emptyTitle} data-testid={titleTestId}>{title}</Title>
      <p className={emptyWhy} data-testid={whyTestId}>{why}</p>
      {children}
    </div>
  );
}
