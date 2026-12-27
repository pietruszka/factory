import { cell as cellVar, DataTable, TableHead } from '../../components/data-table';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import { DASH } from '../../format';
import type { GateResponse } from '../../hooks/use-gate-evidence';
import { CheckLines, type Shown } from './check-lines';
import { lookedCol, note, quiet, rowsCol, section, verifierCol, verifierResultCol } from './gate-evidence.css';

const cell = cellVar.gate;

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
          <TableHead density="gate" columns={['Verifier', 'Rows', 'What it looked at', 'Result']} />
          <tbody>
            {verifiers.map((verifier) => {
              const id = verifier.id === null ? 'unknown' : String(verifier.id);
              return (
                <tr key={id}>
                  <td className={cell} data-testid={`gate-evidence.verifier.${id}.name`}>{verifier.verifier ?? DASH}</td>
                  <td className={cell} data-testid={`gate-evidence.verifier.${id}.count`}>{String(verifier.checks.length)}</td>
                  <td className={cell}>
                    {verifier.checks.length === 0 ? <span className={quiet}>no check rows</span> : (
                      <CheckLines checks={verifier.checks} testId={`gate-evidence.verifier.${id}`} markMisses />
                    )}
                  </td>
                  <td className={cell}>
                    <StatusBadge tone={verifier.shown.data} size="gate" dot stateAttr="state" testId={`gate-evidence.verifier.${id}.state`}>{verifier.shown.text}</StatusBadge>
                  </td>
                </tr>
              );
            })}
          </tbody>
      </DataTable>
    </section>
  );
}
