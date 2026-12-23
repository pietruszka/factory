import { useState, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { emptyMark, emptyPanel, emptyTitle, emptyWhy } from '../../components/empty-state.css';
import { TextButton } from '../../components/text-button';
import type { StepResponse } from '../../hooks/use-run-step';
import {
  code,
  emptyPrompt,
  kickerInline,
  labelRow,
  pendingWord,
  planClip,
  planEmpty,
  planExpand,
  planFade,
  planBanner,
  planHead,
  planMeta,
  planTitles,
  planMismatch,
  planMismatchTitle,
  planPanel,
  planProse,
  planToggle,
  planToggleButton,
  planYaml,
  planYamlCode,
  planYamlFence,
  planYamlKey,
  planYamlLabel,
  planYamlLang,
  planYamlString,
} from './step-detail.css';

type StepFiles = NonNullable<StepResponse['step']>;
type PlanMd = NonNullable<StepFiles['plan_md']>;
type PlanOutputs = NonNullable<StepFiles['plan_outputs']>;

// shortcut: collapse follows line count, not measured height, so jsdom tests stay behaviour-only; upgrade if a short file with a tall block must collapse.
const PREVIEW_LINES = 40;

const REASON: Record<Exclude<PlanMd['state'], 'ok' | 'pending'>, string> = {
  missing: 'The plan step failed before it wrote plan.md, or the file is not in the run folder.',
  unreadable: 'plan.md is on disk but cannot be read as UTF-8.',
  expired: 'plan.md is gone. The run ended 30 days or more ago, or a retention_cleaned event lists it.',
};

function kbLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  const figure = kb >= 10 ? String(Math.round(kb)) : kb.toFixed(1);
  return `${figure} KB`;
}

function shortHash(hash: string | null): string {
  if (hash === null || hash === '') return '\u2013';
  return `${hash.slice(0, 8)}..`;
}

function safeHref(href: string | undefined): string | null {
  if (href === undefined || href === '') return null;
  try {
    const url = new URL(href);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return href;
  } catch {
    return null;
  }
}

function PlanLink({ href, children }: { href?: string; children?: ReactNode }) {
  const safe = safeHref(href);
  if (safe === null) return <span>{children}</span>;
  return <a href={safe} rel="noreferrer">{children}</a>;
}

function PlanImage({ alt }: { alt?: string }) {
  if (alt === undefined || alt === '') return null;
  return <span>{alt}</span>;
}

function metaLine(plan: PlanMd, outputs: PlanOutputs | null): string {
  const source = outputs?.approval === 'changed' ? 'Rendered from plan.md on disk' : 'Rendered from plan.md';
  const count = plan.lines === 1 ? '1 line' : `${String(plan.lines ?? 0)} lines`;
  const hash = outputs?.plan_hash == null ? '' : ` \u00b7 sha256 ${outputs.plan_hash.slice(0, 8)}..`;
  return `${source} \u00b7 read-only${hash} \u00b7 ${count} \u00b7 ${kbLabel(plan.bytes ?? 0)}`;
}

function mismatchLine(outputs: PlanOutputs): string {
  return `The plan.md shown below is the file on disk now (sha256 ${shortHash(outputs.plan_hash)}). It is not the version that was approved (sha256 ${shortHash(outputs.approved_hash)}), so the approval no longer applies.`;
}

function EmptyPlan({ state, promptPath }: { state: keyof typeof REASON; promptPath: string }) {
  return (
    <div data-testid="step-detail.plan-viewer">
      <div className={planHead}>
        <span className={kickerInline}>PLAN.MD</span>
        <p className={planMeta}>{'plan.md \u00b7 not found'}</p>
      </div>
      <div className={`${emptyPanel} ${planEmpty}`}>
        <span className={emptyMark} aria-hidden="true">∅</span>
        <p className={emptyTitle} data-testid="step-detail.plan-viewer.empty">No plan.md to show</p>
        <p className={emptyWhy} data-testid="step-detail.plan-viewer.empty.why">{REASON[state]}</p>
        <p className={emptyPrompt}>
          The prompt is still here:{' '}
          <TextButton href="#request" testId="step-detail.plan-viewer.empty.prompt">{`${promptPath} → Request and prompt`}</TextButton>
        </p>
      </div>
    </div>
  );
}

function yamlLine(line: string): ReactNode {
  if (line.trim() === '---') return <span className={planYamlFence}>{line}</span>;
  const keyed = /^( *)(?:(-) +)?([A-Za-z_][\w]*)(:)(.*)$/.exec(line);
  if (keyed !== null) {
    const indent = keyed[1] ?? '';
    const dash = keyed[2];
    const key = keyed[3] ?? '';
    const rest = keyed[5] ?? '';
    const trimmed = rest.trim();
    const string = trimmed !== '' && trimmed !== '[]' && !/^-?\d+$/.test(trimmed);
    return (
      <>
        {indent}
        {dash === undefined ? null : `${dash} `}
        <span className={planYamlKey}>{key}</span>
        {':'}
        {string ? <span className={planYamlString}>{rest}</span> : rest}
      </>
    );
  }
  const item = /^( *)(- +)(.*)$/.exec(line);
  if (item !== null && item[3] !== '') {
    return <>{item[1]}{item[2]}<span className={planYamlString}>{item[3]}</span></>;
  }
  return line;
}

function YamlText({ source }: { source: string }) {
  const lines = source.split('\n');
  return lines.map((line, index) => (
    <span key={index}>
      {yamlLine(line)}
      {index < lines.length - 1 ? '\n' : null}
    </span>
  ));
}

function Rendered({ plan }: { plan: PlanMd }) {
  return (
    <>
      {plan.front_matter === null ? null : (
        <>
          <p className={planYamlLabel}>Front matter · plan contract</p>
          <div className={planYaml}>
            <span className={planYamlLang}>yaml</span>
            <pre className={planYamlCode} data-testid="step-detail.plan-viewer.front-matter"><YamlText source={`---\n${plan.front_matter}\n---`} /></pre>
          </div>
        </>
      )}
      <div className={planProse} data-testid="step-detail.plan-viewer.body">
        <Markdown remarkPlugins={[remarkGfm]} components={{ a: PlanLink, img: PlanImage }}>
          {plan.body ?? ''}
        </Markdown>
      </div>
    </>
  );
}

export function PlanViewer({ plan, outputs, promptPath }: {
  plan: PlanMd | null;
  outputs: PlanOutputs | null;
  promptPath: string;
}) {
  const [mode, setMode] = useState<'rendered' | 'raw'>('rendered');
  const [open, setOpen] = useState(false);
  if (plan === null) return null;
  if (plan.state === 'pending') {
    return (
      <div data-testid="step-detail.plan-viewer">
        <div className={labelRow}>
          <span className={kickerInline}>PLAN.MD</span>
          <span className={pendingWord} data-testid="step-detail.plan-viewer.pending">pending</span>
        </div>
      </div>
    );
  }
  if (plan.state !== 'ok') return <EmptyPlan state={plan.state} promptPath={promptPath} />;
  const long = (plan.lines ?? 0) > PREVIEW_LINES;
  const collapsed = long && !open;
  return (
    <div data-testid="step-detail.plan-viewer">
      {outputs?.approval === 'changed' ? (
        <p className={planMismatch} data-testid="step-detail.plan-viewer.mismatch">
          <span className={planMismatchTitle}>HASH MISMATCH</span>
          {` ${mismatchLine(outputs)}`}
        </p>
      ) : null}
      <div className={planBanner}>
        <div className={planTitles}>
          <span className={kickerInline}>PLAN.MD</span>
          <p className={planMeta} data-testid="step-detail.plan-viewer.meta">{metaLine(plan, outputs)}</p>
        </div>
        <div className={planToggle} data-testid="step-detail.plan-viewer.toggle" data-state={mode}>
          <button type="button" className={planToggleButton} data-testid="step-detail.plan-viewer.toggle.rendered" aria-pressed={mode === 'rendered'} onClick={() => setMode('rendered')}>Rendered</button>
          <button type="button" className={planToggleButton} data-testid="step-detail.plan-viewer.toggle.raw" aria-pressed={mode === 'raw'} onClick={() => setMode('raw')}>Raw</button>
        </div>
      </div>
      <div className={planPanel}>
        <div className={planClip} data-collapsed={collapsed ? 'true' : 'false'}>
          {mode === 'raw'
            ? <pre className={code} data-testid="step-detail.plan-viewer.raw">{plan.text}</pre>
            : <Rendered plan={plan} />}
          {collapsed ? <div className={planFade} /> : null}
        </div>
        {long ? (
          <button type="button" className={planExpand} data-testid="step-detail.plan-viewer.expand" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {open ? 'Show less \u2191' : `Show full plan (${String(plan.lines ?? 0)} lines) \u2193`}
          </button>
        ) : null}
      </div>
    </div>
  );
}
