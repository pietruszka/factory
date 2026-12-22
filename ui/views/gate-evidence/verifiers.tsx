import { cell as cellVar, DataTable, head as headVar } from '../../components/data-table';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import { DASH } from '../../format';
import type { GateResponse } from '../../hooks/use-gate-evidence';
import { lines, lookedCol, miss, note, quiet, rowsCol, section, verifierCol, verifierResultCol } from './gate-evidence.css';

const cell = cellVar.gate;
const head = headVar.gate;

interface Shown {
  text: string;
  data: 'pass' | 'failed' | 'inspected_nothing';
}

export function Verifiers({ verifiers }: { verifiers: Array<GateResponse['verifiers'][number] & { shown: Shown }> }) {
  return (
    <section className={section}>
      <SectionHeader title="Verifiers" variant="gate">
        <p className={note}>verifier events and their check rows</p>
      </SectionHeader>
      <DataTable density="gate">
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
                    <StatusBadge tone={verifier.shown.data} size="gate" border="gate" dot stateAttr="state" testId={`gate-evidence.verifier.${id}.state`}>{verifier.shown.text}</StatusBadge>
                  </td>
                </tr>
              );
            })}
          </tbody>
      </DataTable>
    </section>
  );
}
