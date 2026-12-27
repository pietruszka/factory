import { useState } from 'react';

import { cell as cellVar, DataTable, TableHead } from '../../components/data-table';
import { FilterChip } from '../../components/filter-chip';
import { HighlightedText } from '../../components/highlighted-text';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import { TextButton } from '../../components/text-button';
import { DASH, localClock, stepTone, viewerZone } from '../../format';
import { useToggleSet } from '../../lib/use-toggle-set';
import {
  approvalDetail, canExpand, cellText, choices, eventDetail, isMalformed, payloadGap, rawBytes, rowsOf, shownEvents, stamp, tokens,
  type LogApproval, type LogEvent,
} from './event-log-rows';
import {
  logApproval, logCheck, logColCost, logColDetail, logColId, logColRole, logColStatus, logColStep,
  logColTime, logColTokens, logColType, logDetail, logDetailBody, logEmpty, logExpand, logExpandOpen,
  logFilters, logFollow, logId, logJson, logLabel, logMalformed,
  logNoRule, logOpen, logPanel, logPayload, logRawHead, logRawNote, logSelect, logTable, logTimeHead, logTimes, logTimesTitle, stepsCard, stepsNote,
} from './run-detail.css';

const cell = cellVar.run;

const ROLES = ['router', 'planner', 'builder', 'gates', 'verifiers', 'reviewer'] as const;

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
  const [opened, toggle] = useToggleSet<number>();
  const shown = shownEvents(events, role, step, typeName, follow, anchor);
  const open = role === 'all' && step === 'all' && typeName === 'all';
  const rows = rowsOf(shown, approvals, open);
  const first = shown[0]?.id ?? null;
  const steps = choices(events, 'step');
  const types = choices(events, 'type');
  const zone = viewerZone();
  const filterEmpty = shown.length === 0 && !open;

  function onFollow(on: boolean): void {
    setAnchor(on ? null : first);
    setFollow(on);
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
            <TableHead density="run" columns={['#', { label: `Time (${zone})`, className: logTimeHead, testId: 'run-detail.log.time' }, 'Step', 'Role', 'Type', 'Status', 'Tokens in / out', 'Cost', 'Detail']} />
            <tbody>
              {rows.map((row, index) => row.kind === 'event' ? (
                <EventRow
                  key={`event-${String(row.event.id)}`}
                  event={row.event}
                  zone={zone}
                  gaps={gaps}
                  open={row.event.id !== null && opened.has(row.event.id)}
                  last={index === rows.length - 1}
                  onToggle={toggle}
                />
              ) : (
                <ApprovalRow
                  key={`approval-${row.approval.plan_hash ?? 'none'}`}
                  approval={row.approval}
                  zone={zone}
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
  zone,
  gaps,
  open,
  last,
  onToggle,
}: {
  event: LogEvent;
  zone: string;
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
        <td className={rowCell} data-testid={`${prefix}.time`}>{localClock(event.started_at, zone)}</td>
        <td className={rowCell} data-testid={`${prefix}.step`}>{cellText(event.step)}</td>
        <td className={rowCell} data-testid={`${prefix}.role`}>{cellText(event.role)}</td>
        <td className={rowCell} data-testid={`${prefix}.type`}>{cellText(event.type)}</td>
        <td className={rowCell} data-testid={`${prefix}.status`}>
          {event.status === null ? DASH : <StatusBadge tone={stepTone(event.status)} size="log" dot>{event.status}</StatusBadge>}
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
                <pre className={logJson} data-testid={`${prefix}.payload`}><HighlightedText lang="json" source={JSON.stringify(event.payload, null, 2)} /></pre>
              </div>
            )}
          </td>
        </tr>
      ) : null}
    </>
  );
}

function ApprovalRow({ approval, zone, last }: { approval: LogApproval; zone: string; last: boolean }) {
  const prefix = `run-detail.log.row.approval.${approval.plan_hash ?? 'none'}`;
  const rowCell = last ? `${cell} ${logNoRule}` : cell;
  return (
    <tr data-testid={prefix}>
      <td className={`${rowCell} ${logId}`}>{DASH}</td>
      <td className={rowCell} data-testid={`${prefix}.time`}>{localClock(approval.approved_at, zone)}</td>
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
