import { useState, type ReactNode } from 'react';

import { cell as cellVar, DataTable, head as headVar } from '../../components/data-table';
import { FilterChip } from '../../components/filter-chip';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import { TextButton } from '../../components/text-button';
import { compactTokens, DASH } from '../../format';
import {
  logApproval, logCheck, logColCost, logColDetail, logColId, logColRole, logColStatus, logColStep,
  logColTime, logColTokens, logColType, logDetail, logDetailBody, logEmpty, logExpand, logExpandOpen,
  logFilters, logFollow, logId, logJson, logJsonAtom, logJsonKey, logJsonString, logLabel, logMalformed,
  logNoRule, logOpen, logPanel, logPayload, logRawHead, logRawNote, logSelect, logTable, logTimes, logTimesTitle, stepsCard, stepsNote,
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
  ended_at?: string | null;
  status: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost: string;
  payload?: unknown;
  payload_raw?: string;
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

function payloadGap(id: number): string {
  return `events.${String(id)}.payload`;
}

function canExpand(event: LogEvent): boolean {
  if (event.type === 'usage' || event.id === null) return false;
  if (typeof event.payload_raw === 'string') return true;
  return event.payload !== undefined && event.payload !== null;
}

function isMalformed(event: LogEvent, gaps: readonly string[]): boolean {
  if (event.id === null || event.type === 'usage') return false;
  return typeof event.payload_raw === 'string' || gaps.includes(payloadGap(event.id));
}

function stamp(iso: string | null | undefined): string {
  return iso === undefined || iso === null || iso.length === 0 ? DASH : iso;
}

function rawBytes(raw: string): number {
  return new TextEncoder().encode(raw).length;
}

function paintJson(source: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const token = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  let last = 0;
  let match = token.exec(source);
  let key = 0;
  while (match !== null) {
    if (match.index > last) nodes.push(source.slice(last, match.index));
    const text = match[0];
    if (match[2] !== undefined) {
      nodes.push(<span key={key} className={logJsonKey}>{match[1]}</span>);
      nodes.push(match[2]);
      key += 1;
    } else if (text.startsWith('"')) {
      nodes.push(<span key={key} className={logJsonString}>{text}</span>);
      key += 1;
    } else {
      nodes.push(<span key={key} className={logJsonAtom}>{text}</span>);
      key += 1;
    }
    last = match.index + text.length;
    match = token.exec(source);
  }
  if (last < source.length) nodes.push(source.slice(last));
  return nodes;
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
  const [opened, setOpened] = useState<ReadonlySet<number>>(() => new Set());
  const shown = shownEvents(events, role, step, typeName, follow, anchor);
  const open = role === 'all' && step === 'all' && typeName === 'all';
  const rows = rowsOf(shown, approvals, open);
  const first = shown[0]?.id ?? null;
  const steps = choices(events, 'step');
  const types = choices(events, 'type');
  const filterEmpty = shown.length === 0 && !open;

  function onFollow(on: boolean): void {
    setAnchor(on ? null : first);
    setFollow(on);
  }

  function toggle(id: number): void {
    setOpened((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function clearFilters(): void {
    setRole('all');
    setStep('all');
    setTypeName('all');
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
      {filterEmpty ? (
        <div className={logEmpty}>
          <p data-testid="run-detail.log.empty">No events match these filters.</p>
          <TextButton testId="run-detail.log.clear" onClick={clearFilters}>clear filters</TextButton>
        </div>
      ) : (
        <DataTable density="run" tableClassName={logTable}>
            <colgroup>
              <col className={logColId} />
              <col className={logColTime} />
              <col className={logColStep} />
              <col className={logColRole} />
              <col className={logColType} />
              <col className={logColStatus} />
              <col className={logColTokens} />
              <col className={logColCost} />
              <col className={logColDetail} />
            </colgroup>
            <thead>
              <tr>
                {['#', 'Time', 'Step', 'Role', 'Type', 'Status', 'Tokens in / out', 'Cost', 'Detail'].map((name) => (
                  <th key={name} className={`${cell} ${head}`}>{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => row.kind === 'event' ? (
                <EventRow
                  key={`event-${String(row.event.id)}`}
                  event={row.event}
                  gaps={gaps}
                  open={row.event.id !== null && opened.has(row.event.id)}
                  last={index === rows.length - 1}
                  onToggle={toggle}
                />
              ) : (
                <ApprovalRow
                  key={`approval-${row.approval.plan_hash ?? 'none'}`}
                  approval={row.approval}
                  last={index === rows.length - 1}
                />
              ))}
            </tbody>
        </DataTable>
      )}
    </section>
  );
}

function EventRow({
  event,
  gaps,
  open,
  last,
  onToggle,
}: {
  event: LogEvent;
  gaps: readonly string[];
  open: boolean;
  last: boolean;
  onToggle: (id: number) => void;
}) {
  const prefix = `run-detail.log.row.${String(event.id)}`;
  const expandable = canExpand(event);
  const malformed = isMalformed(event, gaps);
  const raw = typeof event.payload_raw === 'string' ? event.payload_raw : null;
  const expanded = open && expandable;
  const rowCell = expanded || (last && !expanded) ? `${cell} ${logNoRule}` : cell;

  function toggle(): void {
    if (event.id === null || !expandable) return;
    onToggle(event.id);
  }

  return (
    <>
      <tr data-testid={prefix} className={open && expandable ? logOpen : undefined}>
        <td className={`${rowCell} ${logId}`}>
          <span data-testid={`${prefix}.id`}>{cellText(event.id === null ? null : String(event.id))}</span>
        </td>
        <td className={rowCell} data-testid={`${prefix}.time`}>{clock(event.started_at)}</td>
        <td className={rowCell} data-testid={`${prefix}.step`}>{cellText(event.step)}</td>
        <td className={rowCell} data-testid={`${prefix}.role`}>{cellText(event.role)}</td>
        <td className={rowCell} data-testid={`${prefix}.type`}>{cellText(event.type)}</td>
        <td className={rowCell} data-testid={`${prefix}.status`}>
          {event.status === null ? DASH : <StatusBadge tone={tone(event.status)} size="log" dot>{event.status}</StatusBadge>}
        </td>
        <td className={rowCell} data-testid={`${prefix}.tokens`}>{tokens(event.input_tokens, event.output_tokens)}</td>
        <td className={rowCell} data-testid={`${prefix}.cost`}>{event.cost}</td>
        <td className={`${rowCell} ${logDetail}`}>
          <span className={malformed ? `${logDetailBody} ${logMalformed}` : logDetailBody}>
            {malformed ? <StatusBadge tone="attention" size="log" dot testId={`${prefix}.malformed`}>malformed</StatusBadge> : null}
            <span data-testid={`${prefix}.detail`}>{eventDetail(event, gaps)}</span>
          </span>
          {expandable ? (
            <button
              type="button"
              className={open ? `${logExpand} ${logExpandOpen}` : logExpand}
              data-testid={`${prefix}.expand`}
              aria-expanded={open}
              aria-label={open ? 'Hide payload' : 'Show payload'}
              onClick={toggle}
            >
              {open ? '\u25be' : '\u25b8'}
            </button>
          ) : null}
        </td>
      </tr>
      {expanded ? (
        <tr>
          <td className={last ? `${cell} ${logPanel} ${logNoRule}` : `${cell} ${logPanel}`} colSpan={9}>
            {raw !== null ? (
              <div className={logPayload} data-testid={`${prefix}.raw`}>
                <p className={logRawHead}>
                  <span data-testid={`${prefix}.raw.bytes`}>{`${payloadGap(event.id ?? 0)} (raw) \u00b7 payload_json \u00b7 ${String(rawBytes(raw))} bytes`}</span>
                  <span data-testid={`${prefix}.raw.invalid`}>invalid JSON</span>
                </p>
                <pre className={logJson} data-testid={`${prefix}.raw.text`}>{raw}</pre>
                <p className={logRawNote} data-testid={`${prefix}.raw.note`}>shown as text, not parsed</p>
              </div>
            ) : (
              <div className={logPayload}>
                <p className={logTimes}>
                  <span className={logTimesTitle}>{`events.${String(event.id)} \u00b7 payload_json`}</span>
                  <span>
                    started_at <span data-testid={`${prefix}.started`}>{stamp(event.started_at)}</span>
                    {' \u00b7 ended_at '}
                    <span data-testid={`${prefix}.ended`}>{stamp(event.ended_at)}</span>
                  </span>
                </p>
                <pre className={logJson} data-testid={`${prefix}.payload`}>{paintJson(JSON.stringify(event.payload, null, 2))}</pre>
              </div>
            )}
          </td>
        </tr>
      ) : null}
    </>
  );
}

function ApprovalRow({ approval, last }: { approval: LogApproval; last: boolean }) {
  const prefix = `run-detail.log.row.approval.${approval.plan_hash ?? 'none'}`;
  const rowCell = last ? `${cell} ${logNoRule}` : cell;
  return (
    <tr data-testid={prefix}>
      <td className={`${rowCell} ${logId}`}>{DASH}</td>
      <td className={rowCell}>{clock(approval.approved_at)}</td>
      <td className={rowCell}>{DASH}</td>
      <td className={rowCell}>{DASH}</td>
      <td className={rowCell} data-testid={`${prefix}.type`}>{DASH}</td>
      <td className={rowCell}>{DASH}</td>
      <td className={rowCell}>{DASH}</td>
      <td className={rowCell}>{DASH}</td>
      <td className={`${rowCell} ${logDetail} ${logApproval}`} data-testid={`${prefix}.detail`}>{approvalDetail(approval)}</td>
    </tr>
  );
}
