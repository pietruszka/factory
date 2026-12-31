import { cell as cellVar, DataTable, TableHead } from '../../components/data-table';
import { EditorLink } from '../../components/editor-link';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import { DASH, span } from '../../format';
import type { GateResponse } from '../../hooks/use-gate-evidence';
import { CheckLines, type Shown } from './check-lines';
import { checkCol, command, commandCol, durationCol, evidence, evidenceCol, gateCol, note, prompt, quiet, resultCol, section } from './gate-evidence.css';
import { Rounds } from './rounds';

const cell = cellVar.gate;

function gateName(checks: readonly { item: string }[]): string {
  const item = checks.find((check) => check.item.startsWith('gates.'))?.item;
  return item === undefined ? DASH : item.slice('gates.'.length);
}

export function CodeGates({ gates }: { gates: Array<GateResponse['gates'][number] & { shown: Shown }> }) {
  return (
    <section className={section}>
      <SectionHeader title="Code gates" variant="gate">
        <p className={note}>the first failure stops the round, and the next round starts from the first gate</p>
      </SectionHeader>
      <DataTable density="gate">
          <colgroup>
            <col className={gateCol} />
            <col className={resultCol} />
            <col className={commandCol} />
            <col className={checkCol} />
            <col className={durationCol} />
            <col className={evidenceCol} />
          </colgroup>
          <TableHead density="gate" columns={['Gate', 'Result', 'Command', 'Check row', 'Duration', 'Evidence']} />
          <Rounds rows={gates} columns={6} testId="gate-evidence.gates">
            {(gate) => {
              const id = gate.id === null ? 'unknown' : String(gate.id);
              return (
                <tr>
                  <td className={cell}>{gateName(gate.checks)}</td>
                  <td className={cell}>
                    <StatusBadge tone={gate.shown.data} size="gate" dot stateAttr="state" testId={`gate-evidence.gate.${id}.state`}>{gate.shown.text}</StatusBadge>
                  </td>
                  <td className={`${cell} ${command}`}>
                    {gate.command === null ? DASH : (
                      <>
                        <span className={prompt}>$ </span>
                        <span data-testid={`gate-evidence.gate.${id}.command`}>{gate.command}</span>
                      </>
                    )}
                  </td>
                  <td className={cell}>
                    {gate.checks.length === 0 ? gate.exit_code === null ? DASH : `exit ${gate.exit_code}` : <CheckLines checks={gate.checks} testId={`gate-evidence.gate.${id}`} />}
                  </td>
                  <td className={`${cell} ${quiet}`} data-testid={`gate-evidence.gate.${id}.duration`}>{span(gate.started_at, gate.ended_at)}</td>
                  <td className={cell}>
                    <span className={gate.log_path === null ? undefined : evidence} data-testid={`gate-evidence.gate.${id}.log`}>{gate.log_path === null ? DASH : <EditorLink root="run" path={gate.log_path}>{gate.log_path}</EditorLink>}</span>
                  </td>
                </tr>
              );
            }}
          </Rounds>
      </DataTable>
    </section>
  );
}
