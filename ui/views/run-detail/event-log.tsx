import { useState } from 'react';

import { cell as cellVar, DataTable, head as headVar } from '../../components/data-table';
import { FilterChip } from '../../components/filter-chip';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import { compactTokens, DASH } from '../../format';
import {
  logApproval, logCheck, logDetail, logFilters, logFollow,
  logHead, logId, logLabel, logSelect, logTable, stepsCard, stepsNote,
} from './run-detail.css';

const cell = cellVar.run;
const head = headVar.run;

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
  payload?: unknown;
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

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function pathTail(path: string): string {
  const parts = path.split('/').filter((part) => part.length > 0);
  const last = parts[parts.length - 1];
  const prev = parts[parts.length - 2];
  if (last === undefined) return path;
  return prev === undefined ? last : `${prev}/${last}`;
}

function scopeLine(body: Record<string, unknown>): string | null {
  if (!Array.isArray(body.changes)) return null;
  const changes: { path: string; kind: string }[] = [];
  for (const change of body.changes) {
    const row = asRecord(change);
    if (row === null) continue;
    const path = textOf(row.path);
    const kind = textOf(row.kind);
    if (path === null || kind === null) continue;
    changes.push({ path, kind });
  }
  const restored = Array.isArray(body.restored) ? body.restored.length : 0;
  if (changes.length === 0) return restored === 0 ? 'no changes' : `${String(restored)} restored`;
  if (changes.length === 1 && restored === 0) {
    const only = changes[0];
    return only === undefined ? null : `${only.path} ${only.kind}`;
  }
  // shortcut: node_modules dominates a build write_scope, name source paths and count the rest
  const source = changes.filter((change) => !change.path.startsWith('node_modules/'));
  const named = source.slice(0, 2);
  if (named.length === 0) return `${String(changes.length)} paths`;
  const label = named.map((change) => `${change.path} ${change.kind}`).join(', ');
  const extra = changes.length - named.length;
  return extra > 0 ? `${label} \u00b7 ${String(extra)} more` : label;
}

function detailLine(type: string | null, payload: unknown): string | null {
  const body = asRecord(payload);
  if (type === null || body === null) return null;
  if (type === 'run_status') {
    const from = textOf(body.from);
    const to = textOf(body.to);
    return from === null || to === null ? null : `${from} \u2192 ${to}`;
  }
  if (type === 'route') {
    const flow = textOf(body.flow);
    const tier = textOf(body.tier);
    const rule = textOf(body.rule);
    return flow === null || tier === null || rule === null ? null : `${flow} \u00b7 ${tier} \u00b7 rule: ${rule}`;
  }
  if (type === 'preflight') {
    if (body.ok === true && Array.isArray(body.checks)) return `${String(body.checks.length)} checks ok`;
    return textOf(asRecord(body.failed)?.code);
  }
  if (type === 'gate') {
    const command = textOf(body.command);
    if (command === null) return null;
    if (body.timed_out === true) return `${command} \u00b7 timed out`;
    return typeof body.exit_code === 'number' ? `${command} \u00b7 exit ${String(body.exit_code)}` : command;
  }
  if (type === 'verifier') {
    const name = textOf(body.verifier);
    const status = textOf(body.status);
    return name === null || status === null ? null : `${name} \u00b7 ${status}`;
  }
  if (type === 'draft_pr') return typeof body.number === 'number' ? `PR #${String(body.number)}` : null;
  if (type === 'review') return textOf(body.verdict);
  if (type === 'loop') return textOf(body.kind);
  if (type === 'frozen_tests' && Array.isArray(body.files)) return `${String(body.files.length)} frozen tests`;
  if (type === 'run_stop') return textOf(body.next);
  if (type === 'write_scope') return scopeLine(body);
  if (type === 'plan_contract') {
    if (body.valid === true && body.approvable === true) {
      const questions = Array.isArray(body.questions) ? body.questions.length : 0;
      return questions === 0 ? 'approvable' : `approvable \u00b7 ${String(questions)} questions`;
    }
    return textOf(body.error) ?? (body.valid === false ? 'not valid' : null);
  }
  if (type === 'worktree_created') {
    const path = textOf(body.path);
    const mode = textOf(body.mode);
    return path === null || mode === null ? null : `${mode} \u00b7 ${pathTail(path)}`;
  }
  if (type === 'worktree_install') {
    const path = textOf(body.path);
    if (path === null) return null;
    return typeof body.exit_code === 'number' ? `${pathTail(path)} \u00b7 exit ${String(body.exit_code)}` : pathTail(path);
  }
  return null;
}

function eventDetail(event: LogEvent, gaps: readonly string[]): string {
  if (event.id !== null) {
    const name = `events.${String(event.id)}.payload`;
    if (gaps.includes(name)) return name;
  }
  return detailLine(event.type, event.payload) ?? DASH;
}

function shortHash(hash: string): string {
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 8)}\u2026${hash.slice(-4)}`;
}

function approvalDetail(approval: LogApproval): string {
  const hash = approval.plan_hash === null ? DASH : shortHash(approval.plan_hash);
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
      <SectionHeader title="Event log">
        <p className={stepsNote} data-testid="run-detail.log.count">{`${String(shown.length)} events \u00b7 newest first`}</p>
      </SectionHeader>
      <div className={logFilters}>
        <span className={logLabel}>Role</span>
        <FilterChip variant="log" pressed={role === 'all'} testId="run-detail.log.role.all" onClick={() => setRole('all')}>all</FilterChip>
        {ROLES.map((name) => (
          <FilterChip key={name} variant="log" pressed={role === name} testId={`run-detail.log.role.${name}`} onClick={() => setRole(name)}>{name}</FilterChip>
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
          <input className={logCheck} type="checkbox" checked={follow} data-testid="run-detail.log.follow" onChange={(event) => onFollow(event.currentTarget.checked)} />
          follow newest
        </label>
      </div>
      <DataTable density="run" tableClassName={logTable}>
          <thead>
            <tr>
              {['#', 'Time', 'Step', 'Role', 'Type', 'Status', 'Tokens in / out', 'Cost', 'Detail'].map((name) => (
                <th key={name} className={`${cell} ${head} ${logHead}`}>{name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => row.kind === 'event' ? <EventRow key={`event-${String(row.event.id)}`} event={row.event} gaps={gaps} /> : (
              <ApprovalRow key={`approval-${row.approval.plan_hash ?? 'none'}`} approval={row.approval} />
            ))}
          </tbody>
      </DataTable>
    </section>
  );
}

function EventRow({ event, gaps }: { event: LogEvent; gaps: readonly string[] }) {
  const prefix = `run-detail.log.row.${String(event.id)}`;
  return (
    <tr data-testid={prefix}>
      <td className={`${cell} ${logId}`} data-testid={`${prefix}.id`}>{cellText(event.id === null ? null : String(event.id))}</td>
      <td className={cell} data-testid={`${prefix}.time`}>{clock(event.started_at)}</td>
      <td className={cell} data-testid={`${prefix}.step`}>{cellText(event.step)}</td>
      <td className={cell} data-testid={`${prefix}.role`}>{cellText(event.role)}</td>
      <td className={cell} data-testid={`${prefix}.type`}>{cellText(event.type)}</td>
      <td className={cell} data-testid={`${prefix}.status`}>
        {event.status === null ? DASH : <StatusBadge tone={tone(event.status)} size="log" border="none" dot>{event.status}</StatusBadge>}
      </td>
      <td className={cell} data-testid={`${prefix}.tokens`}>{tokens(event.input_tokens, event.output_tokens)}</td>
      <td className={cell} data-testid={`${prefix}.cost`}>{event.cost}</td>
      <td className={`${cell} ${logDetail}`} data-testid={`${prefix}.detail`}>{eventDetail(event, gaps)}</td>
    </tr>
  );
}

function ApprovalRow({ approval }: { approval: LogApproval }) {
  const prefix = `run-detail.log.row.approval.${approval.plan_hash ?? 'none'}`;
  return (
    <tr data-testid={prefix}>
      <td className={`${cell} ${logId}`}>{DASH}</td>
      <td className={cell}>{clock(approval.approved_at)}</td>
      <td className={cell}>{DASH}</td>
      <td className={cell}>{DASH}</td>
      <td className={cell} data-testid={`${prefix}.type`}>{DASH}</td>
      <td className={cell}>{DASH}</td>
      <td className={cell}>{DASH}</td>
      <td className={cell}>{DASH}</td>
      <td className={`${cell} ${logDetail} ${logApproval}`} data-testid={`${prefix}.detail`}>{approvalDetail(approval)}</td>
    </tr>
  );
}
