import { useState } from 'react';

import { compactTokens } from '../run-list/display';
import {
  badge, cell, head, heading, logApproval, logChip, logFilters, logFollow, logLabel, logSelect,
  stepsCard, stepsHead, stepsNote, table, tableWrap,
} from './run-detail.css';

const DASH = '\u2013';
const ROLES = ['router', 'planner', 'builder', 'gates', 'verifiers', 'reviewer'] as const;

interface LogEvent {
  id: number | null;
  type: string | null;
  step: string | null;
  role: string | null;
  started_at: string | null;
  status: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost: string;
}

interface LogApproval {
  plan_hash: string | null;
  approver: string | null;
  client: string | null;
  approved_at: string | null;
}

type Row =
  | { kind: 'event'; event: LogEvent }
  | { kind: 'approval'; approval: LogApproval };

function clock(iso: string | null): string {
  if (iso === null || iso.length < 19 || iso.charAt(10) !== 'T') return DASH;
  return iso.slice(11, 19);
}

function tokens(input: number | null, output: number | null): string {
  if (input === null && output === null) return DASH;
  const left = input === null ? DASH : compactTokens(String(Math.trunc(input)));
  const right = output === null ? DASH : compactTokens(String(Math.trunc(output)));
  return `${left} / ${right}`;
}

function eventDetail(event: LogEvent, gaps: readonly string[]): string {
  if (event.id === null) return DASH;
  const name = `events.${String(event.id)}.payload`;
  return gaps.includes(name) ? name : DASH;
}

function approvalDetail(approval: LogApproval): string {
  const hash = approval.plan_hash ?? DASH;
  const who = approval.approver ?? DASH;
  const client = approval.client ?? DASH;
  return `approvals row \u00b7 plan ${hash} \u00b7 ${who} \u00b7 ${client}`;
}

function choices(events: readonly LogEvent[], field: 'step' | 'type'): string[] {
  const seen = new Set<string>();
  const values: string[] = [];
  for (const event of events) {
    const value = event[field];
    if (value === null || seen.has(value)) continue;
    seen.add(value);
    values.push(value);
  }
  return values;
}

function shownEvents(
  events: readonly LogEvent[],
  role: string,
  step: string,
  typeName: string,
  follow: boolean,
  anchor: number | null,
): LogEvent[] {
  const matched: LogEvent[] = [];
  for (const event of events) {
    if (role !== 'all' && event.role !== role) continue;
    if (step !== 'all' && event.step !== step) continue;
    if (typeName !== 'all' && event.type !== typeName) continue;
    if (!follow && anchor !== null && event.id !== null && event.id > anchor) continue;
    matched.push(event);
  }
  const copy = matched.slice();
  copy.sort((left, right) => (right.id ?? -1) - (left.id ?? -1));
  return copy;
}

function rowsOf(events: readonly LogEvent[], approvals: readonly LogApproval[], includeApprovals: boolean): Row[] {
  const rows: Row[] = [];
  for (const event of events) rows.push({ kind: 'event', event });
  if (!includeApprovals) return rows;
  const ordered = approvals.slice();
  ordered.sort((left, right) => (left.approved_at ?? '').localeCompare(right.approved_at ?? ''));
  for (const approval of ordered) {
    const at = approval.approved_at ?? '';
    let index = rows.length;
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (row === undefined || row.kind !== 'event') continue;
      if ((row.event.started_at ?? '') < at) {
        index = i;
        break;
      }
    }
    rows.splice(index, 0, { kind: 'approval', approval });
  }
  return rows;
}

function tone(status: string): 'live' | 'ok' | 'attention' | 'neutral' {
  if (status === 'running') return 'live';
  if (status === 'done') return 'ok';
  if (status === 'failed') return 'attention';
  return 'neutral';
}

function cellText(value: string | null): string {
  return value === null ? DASH : value;
}

export function EventLog({
  events,
  gaps,
  approvals,
}: {
  events: readonly LogEvent[];
  gaps: readonly string[];
  approvals: readonly LogApproval[];
}) {
  const [role, setRole] = useState('all');
  const [step, setStep] = useState('all');
  const [typeName, setTypeName] = useState('all');
  const [follow, setFollow] = useState(true);
  const [anchor, setAnchor] = useState<number | null>(null);
  const shown = shownEvents(events, role, step, typeName, follow, anchor);
  const open = role === 'all' && step === 'all' && typeName === 'all';
  const rows = rowsOf(shown, approvals, open);
  const first = shown[0]?.id ?? null;
  const steps = choices(events, 'step');
  const types = choices(events, 'type');

  function onFollow(on: boolean): void {
    setAnchor(on ? null : first);
    setFollow(on);
  }

  return (
    <section className={stepsCard}>
      <div className={stepsHead}>
        <h2 className={heading}>Event log</h2>
        <p className={stepsNote} data-testid="run-detail.log.count">{`${String(shown.length)} events \u00b7 newest first`}</p>
      </div>
      <div className={logFilters}>
        <span className={logLabel}>Role</span>
        <button type="button" className={logChip} aria-pressed={role === 'all'} data-testid="run-detail.log.role.all" onClick={() => setRole('all')}>all</button>
        {ROLES.map((name) => (
          <button key={name} type="button" className={logChip} aria-pressed={role === name} data-testid={`run-detail.log.role.${name}`} onClick={() => setRole(name)}>{name}</button>
        ))}
        <span className={logLabel}>Step</span>
        <select className={logSelect} data-testid="run-detail.log.step" value={step} onChange={(event) => setStep(event.currentTarget.value)}>
          <option value="all">all steps</option>
          {steps.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <span className={logLabel}>Type</span>
        <select className={logSelect} data-testid="run-detail.log.type" value={typeName} onChange={(event) => setTypeName(event.currentTarget.value)}>
          <option value="all">all types</option>
          {types.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <label className={logFollow}>
          <input type="checkbox" checked={follow} data-testid="run-detail.log.follow" onChange={(event) => onFollow(event.currentTarget.checked)} />
          follow newest
        </label>
      </div>
      <div className={tableWrap}>
        <table className={table}>
          <thead>
            <tr>
              {['#', 'Time', 'Step', 'Role', 'Type', 'Status', 'Tokens in / out', 'Cost', 'Detail'].map((name) => (
                <th key={name} className={`${cell} ${head}`}>{name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => row.kind === 'event' ? <EventRow key={`event-${String(row.event.id)}`} event={row.event} gaps={gaps} /> : (
              <ApprovalRow key={`approval-${row.approval.plan_hash ?? 'none'}`} approval={row.approval} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function EventRow({ event, gaps }: { event: LogEvent; gaps: readonly string[] }) {
  const prefix = `run-detail.log.row.${String(event.id)}`;
  return (
    <tr data-testid={prefix}>
      <td className={cell}>{cellText(event.id === null ? null : String(event.id))}</td>
      <td className={cell} data-testid={`${prefix}.time`}>{clock(event.started_at)}</td>
      <td className={cell} data-testid={`${prefix}.step`}>{cellText(event.step)}</td>
      <td className={cell} data-testid={`${prefix}.role`}>{cellText(event.role)}</td>
      <td className={cell} data-testid={`${prefix}.type`}>{cellText(event.type)}</td>
      <td className={cell} data-testid={`${prefix}.status`}>
        {event.status === null ? DASH : <span className={badge} data-variant={tone(event.status)}>{event.status}</span>}
      </td>
      <td className={cell} data-testid={`${prefix}.tokens`}>{tokens(event.input_tokens, event.output_tokens)}</td>
      <td className={cell} data-testid={`${prefix}.cost`}>{event.cost}</td>
      <td className={cell} data-testid={`${prefix}.detail`}>{eventDetail(event, gaps)}</td>
    </tr>
  );
}

function ApprovalRow({ approval }: { approval: LogApproval }) {
  const prefix = `run-detail.log.row.approval.${approval.plan_hash ?? 'none'}`;
  return (
    <tr data-testid={prefix}>
      <td className={cell}>{DASH}</td>
      <td className={cell}>{clock(approval.approved_at)}</td>
      <td className={cell}>{DASH}</td>
      <td className={cell}>{DASH}</td>
      <td className={cell} data-testid={`${prefix}.type`}>{DASH}</td>
      <td className={cell}>{DASH}</td>
      <td className={cell}>{DASH}</td>
      <td className={cell}>{DASH}</td>
      <td className={`${cell} ${logApproval}`} data-testid={`${prefix}.detail`}>{approvalDetail(approval)}</td>
    </tr>
  );
}
