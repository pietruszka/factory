import { DASH } from '../../format';
import type { GateResponse } from '../../hooks/use-gate-evidence';
import { cell, head, heading, lines, lookedCol, miss, note, quiet, rowsCol, section, sectionHead, state as stateClass, table, tableWrap, verifierCol, verifierResultCol } from './gate-evidence.css';

interface Shown {
  text: string;
  data: 'pass' | 'failed' | 'inspected_nothing';
}

export function Verifiers({ verifiers }: { verifiers: Array<GateResponse['verifiers'][number] & { shown: Shown }> }) {
  return (
    <section className={section}>
      <div className={sectionHead}>
        <h2 className={heading}>Verifiers</h2>
        <p className={note}>verifier events and their check rows</p>
      </div>
      <div className={tableWrap}>
        <table className={table}>
          <colgroup>
            <col className={verifierCol} />
            <col className={rowsCol} />
            <col className={lookedCol} />
            <col className={verifierResultCol} />
          </colgroup>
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
                  <td className={cell} data-testid={`gate-evidence.verifier.${id}.name`}>{verifier.verifier ?? DASH}</td>
                  <td className={cell} data-testid={`gate-evidence.verifier.${id}.count`}>{String(verifier.checks.length)}</td>
                  <td className={cell}>
                    {verifier.checks.length === 0 ? <span className={quiet}>no check rows</span> : (
                      <span className={lines}>
                        {verifier.checks.map((check) => (
                          <span key={check.item} className={check.ok ? undefined : miss}>
                            <span data-testid={`gate-evidence.verifier.${id}.row.${check.item}`}>{check.item}</span>
                            {check.note === null ? null : (
                              <>
                                {' \u00b7 '}
                                <span data-testid={`gate-evidence.verifier.${id}.row.${check.item}.note`}>{check.note}</span>
                              </>
                            )}
                          </span>
                        ))}
                      </span>
                    )}
                  </td>
                  <td className={cell}>
                    <span className={stateClass} data-state={verifier.shown.data} data-testid={`gate-evidence.verifier.${id}.state`}>{verifier.shown.text}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
