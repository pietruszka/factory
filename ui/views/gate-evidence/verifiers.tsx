import type { GateResponse } from '../../hooks/use-gate-evidence';
import { cell, head, heading, mono, state as stateClass, table } from './gate-evidence.css';

interface Shown {
  text: string;
  data: 'pass' | 'failed' | 'inspected_nothing';
}

const DASH = '\u2013';

export function Verifiers({ verifiers }: { verifiers: Array<GateResponse['verifiers'][number] & { shown: Shown }> }) {
  return (
    <section>
      <h2 className={heading}>Verifiers</h2>
      <table className={table}>
        <thead>
          <tr>
            <th className={`${cell} ${head}`}>Verifier</th>
            <th className={`${cell} ${head}`}>Rows</th>
            <th className={`${cell} ${head}`}>What it looked at</th>
            <th className={`${cell} ${head}`}>Result</th>
          </tr>
        </thead>
        <tbody>
          {verifiers.map((verifier) => {
            const id = verifier.id === null ? 'unknown' : String(verifier.id);
            return (
              <tr key={id}>
                <td className={`${cell} ${mono}`} data-testid={`gate-evidence.verifier.${id}.name`}>{verifier.verifier ?? DASH}</td>
                <td className={`${cell} ${mono}`} data-testid={`gate-evidence.verifier.${id}.count`}>{String(verifier.checks.length)}</td>
                <td className={cell}>
                  {verifier.checks.length === 0 ? DASH : verifier.checks.map((check) => (
                    <span key={check.item}>
                      <span className={mono} data-testid={`gate-evidence.verifier.${id}.row.${check.item}`}>{check.item}</span>
                      {check.note === null ? null : (
                        <>
                          {' \u00b7 '}
                          <span className={mono} data-testid={`gate-evidence.verifier.${id}.row.${check.item}.note`}>{check.note}</span>
                        </>
                      )}
                    </span>
                  ))}
                </td>
                <td className={cell}>
                  <span className={stateClass} data-state={verifier.shown.data} data-testid={`gate-evidence.verifier.${id}.state`}>{verifier.shown.text}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
