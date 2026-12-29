import { useDeferredValue, useState, ViewTransition, type ReactNode } from 'react';

import stillSvg from '../../design/automaton/loading/conveyor-loading.svg?raw';
import loopSvg from '../../design/automaton/loading/conveyor-loading-animated.svg?raw';
import { conveyor, emptyMark, emptyPanel, emptyTitle, emptyWhy, errorLine, gate, loadingLine, loadingView, scanLine } from './empty-state.css';

// The design files carry an opaque canvas and wide margins. The page needs neither.
function toUri(svg: string): string {
  const bare = svg.replace(/<g id="background">.*?<\/g>/s, '').replace('viewBox="0 0 1280 720"', 'viewBox="80 155 1120 395"')
    .replace('width="1280" height="720"', 'width="1120" height="395"');
  return `data:image/svg+xml,${encodeURIComponent(bare)}`;
}

const still = toUri(stillSvg);
const loop = toUri(loopSvg);

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

export function QueryState({
  testId,
  error,
  children,
}: {
  testId?: string;
  error?: boolean;
  children: ReactNode;
}) {
  if (error === true) return <p className={errorLine} data-testid={testId}>{children}</p>;
  return (
    <div className={loadingView} data-testid={testId}>
      <img className={conveyor} src={prefersReducedMotion() ? still : loop} alt="" data-testid="app.loading.conveyor" />
      <p className={loadingLine} role="status">{children}</p>
    </div>
  );
}

/**
 * The loading view until `query` has data (and `ready` holds), or the error when it failed with nothing loaded.
 * Then `children`, revealed by the Gate Scan Handoff if the loading view was shown first.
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
  const [waited] = useState(data === undefined);
  // A failed later poll keeps `data`, so it is not an error here.
  if (query.isError && query.data === undefined) return <QueryState error testId={testId}>could not load {what}</QueryState>;
  if (data === undefined || !revealed || children === undefined) {
    return (
      <ViewTransition key="loading" exit="gate-out" default="none">
        <div><QueryState>loading {what}...</QueryState></div>
      </ViewTransition>
    );
  }
  return (
    <>
      {/* The keys matter: without them React updates the loading boundary in place and nothing exits or enters. */}
      <ViewTransition key="page" enter={waited ? 'gate-in' : 'none'} default="none">
        <div>{children(data)}</div>
      </ViewTransition>
      {waited && !prefersReducedMotion() ? (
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
