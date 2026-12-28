import { QueryGate } from '../../components/empty-state';
import { useRefinement } from '../../hooks/use-refinement';
import { useRun } from '../../hooks/use-run';
import { stack } from './refinement.css';
import { Documents } from './refinement-documents';
import { Mockup } from './refinement-mockup';
import { Pause } from './refinement-pause';
import { Questions } from './refinement-questions';

/** Flow C on the run page. Read only: a person approves or asks for changes with `factory resume`. */
export function Refinement() {
  const run = useRun();
  const query = useRefinement(run.run_id, run.status);
  if (query.data === undefined) return <QueryGate query={query} error="could not load refinement" testId="refinement.error" />;
  const body = query.data.refinement;
  if (body === null) return <p data-testid="refinement.empty">this run has no refinement</p>;
  return (
    <div className={stack}>
      <Pause run={run} body={body} />
      <Questions questions={body.questions} approval={body.approval} />
      <Documents decisions={body.decisions} criteria={body.criteria} accepted={body.approval === null ? [] : body.questions} />
      <Mockup mockup={body.mockup} approval={body.approval} />
    </div>
  );
}
