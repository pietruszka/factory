import { QueryState } from '../../components/empty-state';
import { useGateEvidence } from '../../hooks/use-gate-evidence';
import { useRun } from '../../hooks/use-run';
import { AcMap } from './ac-map';
import { CodeGates } from './code-gates';
import { pair, stack } from './gate-evidence.css';
import { Verifiers } from './verifiers';

interface Shown {
  text: string;
  data: 'pass' | 'failed' | 'inspected_nothing';
}

// Event row status is `failed` for inspected_nothing; the payload status and the rows decide the word.
function stateOf(checks: readonly { ok: boolean }[], status: string | null): Shown {
  if (checks.length === 0 || status === 'inspected_nothing') return { text: 'inspected_nothing', data: 'inspected_nothing' };
  if (checks.some((check) => !check.ok)) return { text: 'failed check', data: 'failed' };
  return { text: 'pass', data: 'pass' };
}

export function GateEvidence() {
  const run = useRun();
  const gateEvidence = useGateEvidence(run.run_id, run.status);
  if (gateEvidence.isError && gateEvidence.data === undefined) return <QueryState error testId="gate-evidence.error">could not load gates</QueryState>;
  if (gateEvidence.data === undefined) return <QueryState>Loading</QueryState>;
  const page = gateEvidence.data;
  return (
    <div className={stack}>
      <CodeGates gates={page.gates.map((gate) => ({
        ...gate,
        shown: stateOf(gate.checks.filter((check) => check.item.startsWith('gates.')), null),
      }))} />
      <div className={pair}>
        <Verifiers verifiers={page.verifiers.map((verifier) => ({ ...verifier, shown: stateOf(verifier.checks, verifier.status) }))} />
        <AcMap acMap={page.ac_map} gaps={page.gaps} verifiers={page.verifiers} frozen={page.frozen_paths} />
      </div>
    </div>
  );
}
