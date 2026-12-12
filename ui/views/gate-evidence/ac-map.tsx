import type { GateResponse } from '../../hooks/use-gate-evidence';
import { acCol, cell, criterion, criterionCol, evidence, foot, head, heading, mapResult, mapResultCol, note, section, sectionHead, table, tableWrap, testCol } from './gate-evidence.css';

const DASH = '\u2013';

interface MapRow {
  key: string;
  ac: string;
  acId: string | null;
  check: string;
  checkId: string | null;
  result: string;
  tone: 'ok' | 'err' | 'warn';
}

function acLabel(item: string): string {
  const match = /^ac-(\d+)$/.exec(item);
  return match === null ? item : `AC-${match[1]}`;
}

function judged(ok: boolean): Pick<MapRow, 'result' | 'tone'> {
  return ok ? { result: 'pass', tone: 'ok' } : { result: 'failed check', tone: 'err' };
}

function rowsOf(verifiers: GateResponse['verifiers'], frozen: readonly string[]): MapRow[] {
  const checks = verifiers.filter((verifier) => verifier.verifier === 'ac_check').flatMap((verifier) => verifier.checks);
  const byItem = new Map(checks.map((check) => [check.item, check]));
  const seen = new Set<string>();
  const rows: MapRow[] = [];
  for (const path of frozen) {
    if (seen.has(path)) continue;
    seen.add(path);
    const check = byItem.get(path);
    rows.push({
      key: path,
      ac: DASH,
      acId: null,
      check: path,
      checkId: `gate-evidence.map.${path}`,
      ...(check === undefined ? { result: 'no row', tone: 'warn' as const } : judged(check.ok)),
    });
  }
  for (const check of checks) {
    if (seen.has(check.item)) continue;
    seen.add(check.item);
    rows.push({
      key: check.item,
      ac: acLabel(check.item),
      acId: `gate-evidence.map.${check.item}`,
      check: check.note ?? DASH,
      checkId: null,
      ...judged(check.ok),
    });
  }
  return rows;
}

export function AcMap({ verifiers, frozen }: { verifiers: GateResponse['verifiers']; frozen: readonly string[] }) {
  const acRows = verifiers.reduce((sum, verifier) => (
    verifier.verifier === 'ac_check' ? sum + verifier.checks.length : sum
  ), 0);
  return (
    <section className={section}>
      <div className={sectionHead}>
        <h2 className={heading}>AC-to-test map</h2>
        <p className={note}>ac_check rows · frozen_tests paths</p>
      </div>
      <div className={tableWrap}>
        <table className={table}>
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
            {rowsOf(verifiers, frozen).map((row) => (
              <tr key={row.key}>
                <td className={cell} data-testid={row.acId ?? undefined}>{row.ac}</td>
                {/* shortcut: plan criterion text is not on the gate payload, show it when the payload has it */}
                <td className={`${cell} ${criterion}`}>{DASH}</td>
                <td className={cell}>
                  <span className={row.check.includes('/') ? evidence : undefined} data-testid={row.checkId ?? undefined}>{row.check}</span>
                </td>
                <td className={cell}>
                  <span className={mapResult} data-tone={row.tone}>{row.result}</span>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className={`${cell} ${foot}`} />
              <td className={`${cell} ${criterion} ${foot}`} colSpan={3}>{acRows} ac_check rows · {frozen.length} frozen tests</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
