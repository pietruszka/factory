import { QueryState } from '../../components/empty-state';
import { useRefinement } from '../../hooks/use-refinement';
import type { DetailRun } from '../../hooks/use-run-detail';
import { stack } from './refinement.css';
import { Documents } from './refinement-documents';
import { Mockup } from './refinement-mockup';
import { Pause } from './refinement-pause';
import { Questions } from './refinement-questions';

/** Flow C on the run page. Read only: a person approves or asks for changes with `factory resume`. */
export function Refinement({ runId, run }: { runId: string; run: DetailRun }) {
  const query = useRefinement(runId, run.status);
  if (query.isError && query.data === undefined) return <QueryState error testId="refinement.error">could not load refinement</QueryState>;
  if (query.data === undefined) return <QueryState>Loading</QueryState>;
  const body = query.data.refinement;
  if (body === null) return <p data-testid="refinement.empty">this run has no refinement</p>;
  return (
    <div className={stack}>
      <Pause run={run} body={body} />
      <Questions questions={body.questions} />
      <Documents decisions={body.decisions} criteria={body.criteria} />
      <Mockup mockup={body.mockup} />
    </div>
  );
}
