import type { ReactNode } from 'react';

import { EditorLink } from '../../components/editor-link';
import { runSub as sub } from '../../components/kpi-tile.css';
import type { DetailRun, DetailStep } from '../../hooks/use-run-detail';
import { DASH, localClock, offsetInRun, span, splitCost, viewerZone } from '../../format';
import { KeyValueRow, RailCard } from './rail-card';
import {
  bar, command, costFigure, costLine, fill, kvList, mark, percent, percentNote, percentRow, pill,
  rail, segment, swatch, tokenList, tokenName, tokenRow, tokenValue, track,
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

type Usage = DetailStep['usage'];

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

/** A command line. The first file of the run folder that it names, such as the prompt of a round, opens in the editor. */
function Command({ text, folder }: { text: string; folder: DetailRun['run_folder'] }) {
  const file = folder?.files.find((name) => text.includes(`${folder.path}/${name}`));
  if (folder === null || file === undefined) return <>{text}</>;
  const path = `${folder.path}/${file}`;
  const at = text.indexOf(path);
  return <>{text.slice(0, at)}<EditorLink root="run" path={file}>{path}</EditorLink>{text.slice(at + path.length)}</>;
}

/** `children` are the cards of the explorer, whose step runs one process per model call. The last one stands for them. */
export function StepRail({ run, row, step, children }: { run: DetailRun; row: DetailStep; step: string; children?: ReactNode }) {
  const usage = row.usage;
  const cost = splitCost(usage.cost);
  const counted = TOKENS.flatMap(([id, column]) => {
    const value = usage[column];
    return value === null || value <= 0 ? [] : [{ id, value }];
  });
  const percentOf = contextPercent(usage);
  const all = run.processes.filter((item) => item.step === step);
  const processes = children === undefined ? all : all.slice(-1);
  return (
    <aside className={rail}>
      <RailCard title="Time">
        <div className={kvList}>
          <KeyValueRow name="started" testId="step-detail.rail.started">{localClock(row.started_at, viewerZone())}</KeyValueRow>
          <KeyValueRow name="ended" testId="step-detail.rail.ended">{localClock(row.ended_at, viewerZone())}</KeyValueRow>
          <KeyValueRow name="duration" testId="step-detail.rail.duration">{span(row.started_at, row.ended_at)}</KeyValueRow>
          <KeyValueRow name="offset in run">{offsetInRun(run.started_at, row.started_at)}</KeyValueRow>
        </div>
      </RailCard>
      <RailCard title="Cost">
        <p className={costLine} data-testid="step-detail.cost">
          <span className={costFigure}>{cost.figure}</span>
          {cost.label === null ? null : <>{' '}<span className={pill}>{cost.label}</span></>}
        </p>
        {usage.detail === null ? null : <p className={sub}>{usage.detail}</p>}
      </RailCard>
      <RailCard title="Tokens">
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
      </RailCard>
      {percentOf === null ? null : (
        <RailCard title="Context window">
          <div className={percentRow}>
            <p className={percent}>{`${percentOf}%`}</p>
            <p className={percentNote}>{`${usage.context_used ?? ''} / ${usage.context_window ?? ''} tokens`}</p>
          </div>
          <div className={track}>
            <span className={fill} style={{ width: `${percentOf}%` }} />
            <span className={mark} />
          </div>
        </RailCard>
      )}
      {children}
      {children !== undefined && all.length === 0 ? (
        <RailCard title="Process">
          <div className={kvList}><KeyValueRow name="state" testId="step-detail.rail.process">not started</KeyValueRow></div>
        </RailCard>
      ) : null}
      {processes.map((item) => (
        <RailCard key={`${item.pid ?? ''}-${item.started_at ?? ''}`} title="Process">
          <div className={kvList}>
            <KeyValueRow name="pid">{item.pid ?? DASH}</KeyValueRow>
            <KeyValueRow name="started">{localClock(item.started_at, viewerZone())}</KeyValueRow>
            <KeyValueRow name="ended">{localClock(item.ended_at, viewerZone())}</KeyValueRow>
          </div>
          {item.command === null ? null : <p className={command}><Command text={item.command} folder={run.run_folder} /></p>}
        </RailCard>
      ))}
    </aside>
  );
}
