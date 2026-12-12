import type { GateResponse } from '../../hooks/use-gate-evidence';
import { cell, head, heading, mono, state as stateClass, table } from './gate-evidence.css';

interface Shown {
  text: string;
  data: 'pass' | 'failed' | 'inspected_nothing';
}

const DASH = '\u2013';

function gateName(checks: readonly { item: string }[]): string {
  const item = checks.find((check) => check.item.startsWith('gates.'))?.item;
  return item === undefined ? DASH : item.slice('gates.'.length);
}

export function CodeGates({ gates }: { gates: Array<GateResponse['gates'][number] & { shown: Shown }> }) {
  return (
    <section>
      <h2 className={heading}>Code gates</h2>
      <table className={table}>
        <thead>
          <tr>
            <th className={`${cell} ${head}`}>Gate</th>
            <th className={`${cell} ${head}`}>Command</th>
            <th className={`${cell} ${head}`}>Exit</th>
            <th className={`${cell} ${head}`}>Check row</th>
            <th className={`${cell} ${head}`}>Evidence</th>
            <th className={`${cell} ${head}`}>Count</th>
            <th className={`${cell} ${head}`}>Result</th>
          </tr>
        </thead>
        <tbody>
          {gates.map((gate) => {
            const id = gate.id === null ? 'unknown' : String(gate.id);
            return (
              <tr key={id}>
                <td className={`${cell} ${mono}`}>{gateName(gate.checks)}</td>
                <td className={`${cell} ${mono}`} data-testid={`gate-evidence.gate.${id}.command`}>{gate.command ?? DASH}</td>
                <td className={`${cell} ${mono}`} data-testid={`gate-evidence.gate.${id}.exit`}>{gate.exit_code === null ? DASH : String(gate.exit_code)}</td>
                <td className={cell}>
                  {gate.checks.map((check) => (
                    <span key={check.item}>
                      <span className={mono} data-testid={`gate-evidence.gate.${id}.row.${check.item}`}>{check.item}</span>
                      {check.note === null ? null : (
                        <>
                          {' \u00b7 '}
                          <span className={mono} data-testid={`gate-evidence.gate.${id}.row.${check.item}.note`}>{check.note}</span>
                        </>
                      )}
                    </span>
                  ))}
                </td>
                <td className={`${cell} ${mono}`} data-testid={`gate-evidence.gate.${id}.log`}>{gate.log_path ?? DASH}</td>
                <td className={`${cell} ${mono}`} data-testid={`gate-evidence.gate.${id}.count`}>{String(gate.checks.length)}</td>
                <td className={cell}>
                  <span className={stateClass} data-state={gate.shown.data} data-testid={`gate-evidence.gate.${id}.state`}>{gate.shown.text}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
