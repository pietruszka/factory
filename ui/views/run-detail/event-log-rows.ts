import { DASH, hashEnds, tokenCount } from '../../format';

export interface LogEvent {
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

export interface LogApproval {
  plan_hash: string | null;
  approver: string | null;
  client: string | null;
  approved_at: string | null;
}

type Row =
  | { kind: 'event'; event: LogEvent }
  | { kind: 'approval'; approval: LogApproval };

export function tokens(input: number | null, output: number | null): string {
  if (input === null && output === null) return DASH;
  return `${tokenCount(input)} / ${tokenCount(output)}`;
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
  if (type === 'draft_pr' || type === 'pr_merged') return typeof body.number === 'number' ? `PR #${String(body.number)}` : null;
  if (type === 'review') return textOf(body.verdict);
  if (type === 'loop') return textOf(body.kind);
  if (type === 'part_started') return `part ${String(body.part)} of ${String(body.total)} \u00b7 ${String(body.title)}`;
  if (type === 'part_committed') return `part ${String(body.part)} \u00b7 ${String(body.commit).slice(0, 7)}`;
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

export function eventDetail(event: LogEvent, gaps: readonly string[]): string {
  if (event.id !== null) {
    const name = `events.${String(event.id)}.payload`;
    if (gaps.includes(name)) return name;
  }
  return detailLine(event.type, event.payload) ?? DASH;
}

export function approvalDetail(approval: LogApproval): string {
  const hash = approval.plan_hash === null ? DASH : hashEnds(approval.plan_hash);
  const who = approval.approver ?? DASH;
  const client = approval.client ?? DASH;
  return `approvals row \u00b7 plan ${hash} \u00b7 ${who} \u00b7 ${client}`;
}

export function choices(events: readonly LogEvent[], field: 'step' | 'type'): string[] {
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

export function shownEvents(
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

export function rowsOf(events: readonly LogEvent[], approvals: readonly LogApproval[], includeApprovals: boolean): Row[] {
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

export function cellText(value: string | null): string {
  return value === null ? DASH : value;
}

export function payloadGap(id: number): string {
  return `events.${String(id)}.payload`;
}

export function canExpand(event: LogEvent): boolean {
  if (event.type === 'usage' || event.id === null) return false;
  if (typeof event.payload_raw === 'string') return true;
  return event.payload !== undefined && event.payload !== null;
}

export function isMalformed(event: LogEvent, gaps: readonly string[]): boolean {
  if (event.id === null || event.type === 'usage') return false;
  return typeof event.payload_raw === 'string' || gaps.includes(payloadGap(event.id));
}

export function stamp(iso: string | null | undefined): string {
  return iso === undefined || iso === null || iso.length === 0 ? DASH : iso;
}

export function rawBytes(raw: string): number {
  return new TextEncoder().encode(raw).length;
}
