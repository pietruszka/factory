import { label as tileLabel, runSub as sub } from '../../components/kpi-tile.css';
import { Panel } from '../../components/panel';
import type { DetailRun } from '../../hooks/use-run-detail';
import { localClock, viewerZone } from './clock';
import { DASH, span, splitCost } from '../../format';
import {
  bar, command, costFigure, costLine, fill, kv, kvKey, kvList, mark, percent, percentNote, percentRow, pill,
  rail, railCard, segment, swatch, tokenList, tokenName, tokenRow, tokenValue, track,
} from './step-detail.css';

// en-US matches the mockup's grouped counts. The OS locale would move the separators.
const counts = new Intl.NumberFormat('en-US');
const TOKENS = [
  ['input', 'input_tokens'],
  ['output', 'output_tokens'],
  ['cache-read', 'cache_read_tokens'],
  ['cache-write', 'cache_write_tokens'],
  ['reasoning', 'reasoning_tokens'],
] as const;

type StepRow = DetailRun['steps'][number];
type Usage = StepRow['usage'];

function offset(runStart: string | null, stepStart: string | null): string {
  const body = span(runStart, stepStart);
  return body === DASH ? DASH : `+${body}`;
}

function contextPercent(usage: Usage): number | null {
  const window = usage.context_window;
  const used = usage.context_used;
  if (window === null || !Number.isInteger(window) || window <= 0) return null;
  if (used === null || !Number.isInteger(used) || used < 0) return null;
  return Math.min(100, Math.round((used / window) * 100));
}

function tokenLabel(id: string): string {
  if (id === 'cache-read') return 'cache read';
  if (id === 'cache-write') return 'cache write';
  return id;
}

export function StepRail({ run, row, step }: { run: DetailRun; row: StepRow; step: string }) {
  const usage = row.usage;
  const cost = splitCost(usage.cost);
  const counted = TOKENS.flatMap(([id, column]) => {
    const value = usage[column];
    return value === null || value <= 0 ? [] : [{ id, value }];
  });
  const percentOf = contextPercent(usage);
  const processes = run.processes.filter((item) => item.step === step);
  return (
    <aside className={rail}>
      <Panel as="section" pad="rail" className={railCard}>
        <p className={tileLabel}>Time</p>
        <div className={kvList}>
          <p className={kv}><span className={kvKey}>started</span><span data-testid="step-detail.rail.started">{localClock(row.started_at, viewerZone())}</span></p>
          <p className={kv}><span className={kvKey}>ended</span><span data-testid="step-detail.rail.ended">{localClock(row.ended_at, viewerZone())}</span></p>
          <p className={kv}><span className={kvKey}>duration</span><span>{span(row.started_at, row.ended_at)}</span></p>
          <p className={kv}><span className={kvKey}>offset in run</span><span>{offset(run.started_at, row.started_at)}</span></p>
        </div>
      </Panel>
      <Panel as="section" pad="rail" className={railCard}>
        <p className={tileLabel}>Cost</p>
        <p className={costLine} data-testid="step-detail.cost">
          <span className={costFigure}>{cost.figure}</span>
          {cost.label === null ? null : <>{' '}<span className={pill}>{cost.label}</span></>}
        </p>
        {usage.detail === null ? null : <p className={sub}>{usage.detail}</p>}
      </Panel>
      <Panel as="section" pad="rail" className={railCard}>
        <p className={tileLabel}>Tokens</p>
        {counted.length === 0 ? null : (
          <div className={bar}>
            {counted.map((part) => (
              <span key={part.id} className={segment} data-tone={part.id} style={{ flexGrow: part.value }} />
            ))}
          </div>
        )}
        <div className={tokenList}>
          {TOKENS.map(([id, column]) => {
            const value = usage[column];
            return (
              <p key={column} className={tokenRow}>
                <span className={swatch} data-tone={id} />
                <span className={tokenName}>{tokenLabel(id)}</span>
                {value === null
                  ? <span className={tokenValue} data-testid={`step-detail.gap.${column}`}>{`${column} absent`}</span>
                  : <span className={tokenValue} data-testid={`step-detail.tokens.${id}`}>{`${counts.format(value)} reported`}</span>}
              </p>
            );
          })}
        </div>
      </Panel>
      {percentOf === null ? null : (
        <Panel as="section" pad="rail" className={railCard}>
          <p className={tileLabel}>Context window</p>
          <div className={percentRow}>
            <p className={percent}>{`${percentOf}%`}</p>
            <p className={percentNote}>{`${usage.context_used ?? ''} / ${usage.context_window ?? ''} tokens`}</p>
          </div>
          <div className={track}>
            <span className={fill} style={{ width: `${percentOf}%` }} />
            <span className={mark} />
          </div>
        </Panel>
      )}
      {processes.map((item) => (
        <Panel key={`${item.pid ?? ''}-${item.started_at ?? ''}`} as="section" pad="rail" className={railCard}>
          <p className={tileLabel}>Process</p>
          <div className={kvList}>
            <p className={kv}><span className={kvKey}>pid</span><span>{item.pid ?? DASH}</span></p>
            <p className={kv}><span className={kvKey}>started</span><span>{localClock(item.started_at, viewerZone())}</span></p>
            <p className={kv}><span className={kvKey}>ended</span><span>{localClock(item.ended_at, viewerZone())}</span></p>
          </div>
          {item.command === null ? null : <p className={command}>{item.command}</p>}
        </Panel>
      ))}
    </aside>
  );
}
