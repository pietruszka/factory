import { cell as cellVar, DataTable, head as headVar } from '../../components/data-table';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import { DASH } from '../../format';
import type { GateResponse } from '../../hooks/use-gate-evidence';
import { checkCol, command, commandCol, durationCol, evidence, evidenceCol, exitCol, gateCol, lines, note, prompt, quiet, resultCol, section } from './gate-evidence.css';

const cell = cellVar.gate;
const head = headVar.gate;

interface Shown {
  text: string;
  data: 'pass' | 'failed' | 'inspected_nothing';
}

function gateName(checks: readonly { item: string }[]): string {
  const item = checks.find((check) => check.item.startsWith('gates.'))?.item;
  return item === undefined ? DASH : item.slice('gates.'.length);
}

export function CodeGates({ gates }: { gates: Array<GateResponse['gates'][number] & { shown: Shown }> }) {
  return (
    <section className={section}>
      <SectionHeader title="Code gates" variant="gate">
        <p className={note}>in config order, the first failure stops the round</p>
      </SectionHeader>
      <DataTable density="gate">
          <colgroup>
            <col className={gateCol} />
            <col className={commandCol} />
            <col className={exitCol} />
            <col className={checkCol} />
            <col className={durationCol} />
            <col className={evidenceCol} />
            <col className={resultCol} />
          </colgroup>
          <thead>
            <tr>
              <th className={`${cell} ${head}`}>Gate</th>
              <th className={`${cell} ${head}`}>Command</th>
              <th className={`${cell} ${head}`}>Exit</th>
              <th className={`${cell} ${head}`}>Check row</th>
              <th className={`${cell} ${head}`}>Duration</th>
              <th className={`${cell} ${head}`}>Evidence</th>
              <th className={`${cell} ${head}`}>Result</th>
            </tr>
          </thead>
          <tbody>
            {gates.map((gate) => {
              const id = gate.id === null ? 'unknown' : String(gate.id);
              return (
                <tr key={id}>
                  <td className={cell}>{gateName(gate.checks)}</td>
                  <td className={`${cell} ${command}`}>
                    {gate.command === null ? DASH : (
                      <>
                        <span className={prompt}>$ </span>
                        <span data-testid={`gate-evidence.gate.${id}.command`}>{gate.command}</span>
                      </>
                    )}
                  </td>
                  <td className={cell} data-testid={`gate-evidence.gate.${id}.exit`}>{gate.exit_code === null ? DASH : String(gate.exit_code)}</td>
                  <td className={cell}>
                    {gate.checks.length === 0 ? DASH : (
                      <span className={lines}>
                        {gate.checks.map((check) => (
                          <span key={check.item}>
                            <span data-testid={`gate-evidence.gate.${id}.row.${check.item}`}>{check.item}</span>
                            {check.note === null ? null : (
                              <>
                                {' \u00b7 '}
                                <span data-testid={`gate-evidence.gate.${id}.row.${check.item}.note`}>{check.note}</span>
                              </>
                            )}
                          </span>
                        ))}
                      </span>
                    )}
                  </td>
                  <td className={`${cell} ${quiet}`}>{DASH}</td>
                  <td className={cell}>
                    <span className={gate.log_path === null ? undefined : evidence} data-testid={`gate-evidence.gate.${id}.log`}>{gate.log_path ?? DASH}</span>
                  </td>
                  <td className={cell}>
                    <StatusBadge tone={gate.shown.data} size="gate" border="gate" dot stateAttr="state" testId={`gate-evidence.gate.${id}.state`}>{gate.shown.text}</StatusBadge>
                  </td>
                </tr>
              );
            })}
          </tbody>
      </DataTable>
    </section>
  );
}
