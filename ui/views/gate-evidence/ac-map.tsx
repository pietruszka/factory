import { cell as cellVar, DataTable, head as headVar } from '../../components/data-table';
import { SectionHeader } from '../../components/section-header';
import { DASH } from '../../format';
import type { GateResponse } from '../../hooks/use-gate-evidence';
import { acCol, criterion, criterionCol, evidence, foot, mapResult, mapResultCol, note, section, testCol } from './gate-evidence.css';

const cell = cellVar.gate;
const head = headVar.gate;

function latestCount(verifiers: GateResponse['verifiers']): number {
  for (let index = verifiers.length - 1; index >= 0; index -= 1) {
    const verifier = verifiers[index];
    if (verifier !== undefined && verifier.verifier === 'ac_check') return verifier.checks.length;
  }
  return 0;
}

function toneOf(result: GateResponse['ac_map'][number]['result']): 'ok' | 'err' | 'warn' {
  if (result === 'pass') return 'ok';
  if (result === 'fail') return 'err';
  return 'warn';
}

function checkText(row: GateResponse['ac_map'][number]): string {
  if (row.path !== null) return row.check ?? DASH;
  if (row.manual) return 'manual';
  return DASH;
}

export function AcMap({
  acMap,
  gaps,
  verifiers,
  frozen,
}: {
  acMap: GateResponse['ac_map'];
  gaps: readonly string[];
  verifiers: GateResponse['verifiers'];
  frozen: readonly string[];
}) {
  return (
    <section className={section}>
      <SectionHeader title="AC-to-test map" variant="gate">
        <p className={note}>ac_check rows · frozen_tests paths</p>
      </SectionHeader>
      {gaps.map((gap) => <p key={gap} className={note} data-testid="gate-evidence.map.gap">{gap}</p>)}
      <DataTable density="gate">
          <colgroup>
            <col className={acCol} />
            <col className={criterionCol} />
            <col className={testCol} />
            <col className={mapResultCol} />
          </colgroup>
          <thead>
            <tr>
              <th className={`${cell} ${head}`}>AC</th>
              <th className={`${cell} ${head}`}>Criterion</th>
              <th className={`${cell} ${head}`}>Test or check</th>
              <th className={`${cell} ${head}`}>Result</th>
            </tr>
          </thead>
          <tbody>
            {acMap.map((row) => {
              const id = `gate-evidence.map.ac-${row.ac}`;
              return (
                <tr key={row.ac}>
                  <td className={cell} data-testid={id}>{`AC-${row.ac}`}</td>
                  <td className={`${cell} ${criterion}`} data-testid={`${id}.text`}>{row.text}</td>
                  <td className={cell}>
                    <span className={row.path !== null ? evidence : undefined} data-testid={`${id}.check`}>{checkText(row)}</span>
                  </td>
                  <td className={cell}>
                    <span className={mapResult} data-tone={toneOf(row.result)} data-testid={`${id}.result`}>{row.result}</span>
                    {row.note === null ? null : ' '}
                    {row.note === null ? null : <span data-testid={`${id}.note`}>{row.note}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td className={`${cell} ${foot}`} />
              <td className={`${cell} ${criterion} ${foot}`} colSpan={3} data-testid="gate-evidence.map.footer">{latestCount(verifiers)} ac_check rows · {frozen.length} frozen tests</td>
            </tr>
          </tfoot>
      </DataTable>
    </section>
  );
}
