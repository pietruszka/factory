import { useGateEvidence, type GateResponse } from '../../hooks/use-gate-evidence';
import { AcMap } from './ac-map';
import { CodeGates } from './code-gates';
import { stack } from './gate-evidence.css';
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

function mapLines(page: GateResponse): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  const add = (value: string): void => {
    if (seen.has(value)) return;
    seen.add(value);
    lines.push(value);
  };
  for (const path of page.frozen_paths) add(path);
  for (const verifier of page.verifiers) {
    if (verifier.verifier !== 'ac_check') continue;
    for (const check of verifier.checks) add(check.item);
  }
  return lines;
}

export function GateEvidence({ runId, status }: { runId: string; status: string | null }) {
  const gateEvidence = useGateEvidence(runId, status);
  if (gateEvidence.isError && gateEvidence.data === undefined) return <p data-testid="gate-evidence.error">could not load gates</p>;
  if (gateEvidence.data === undefined) return <p>Loading</p>;
  const page = gateEvidence.data;
  return (
    <div className={stack}>
      <CodeGates gates={page.gates.map((gate) => ({ ...gate, shown: stateOf(gate.checks, null) }))} />
      <Verifiers verifiers={page.verifiers.map((verifier) => ({ ...verifier, shown: stateOf(verifier.checks, verifier.status) }))} />
      <AcMap lines={mapLines(page)} />
    </div>
  );
}
