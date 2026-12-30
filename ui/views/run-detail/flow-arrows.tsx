import { useLayoutEffect, useRef, useState } from 'react';

import type { FlowEdge } from '../../lib/flow';
import { arrow, arrowChip, arrowLayer } from './flow.css';

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
  stage: string;
  row: number;
}

type Point = readonly [number, number];

/** How far an arrow that passes another card runs beside the column. */
const ASIDE = 6;

/** The corners of an arrow. `paired` steps have an arrow each way, so the two stand apart. */
function cornersOf(edge: FlowEdge, from: Box, to: Box, paired: boolean): Point[] {
  const middle = (box: Box) => (box.top + box.bottom) / 2;
  if (from.stage !== to.stage) {
    const turn = (from.right + to.left) / 2;
    return [[from.right, middle(from)], [turn, middle(from)], [turn, middle(to)], [to.left, middle(to)]];
  }
  if (Math.abs(from.row - to.row) === 1) {
    const shift = paired ? (from.right - from.left) / 5 : 0;
    const x = (from.left + from.right) / 2 + (from.row < to.row ? -shift : shift);
    return from.row < to.row ? [[x, from.bottom], [x, to.top]] : [[x, from.top], [x, to.bottom]];
  }
  const side = edge.kind === 'back' ? from.left : from.right;
  const out = edge.kind === 'back' ? side - ASIDE : side + ASIDE;
  return [[side, middle(from)], [out, middle(from)], [out, middle(to)], [side, middle(to)]];
}

/** A small triangle at the last corner, along the last line. */
function headOf(corners: readonly Point[]): string {
  const [x, y] = corners.at(-1) ?? [0, 0];
  const [px, py] = corners.at(-2) ?? [x, y];
  const [dx, dy] = [Math.sign(x - px), Math.sign(y - py)];
  return `M${x} ${y}L${x - dx * 6 + dy * 3} ${y - dy * 6 + dx * 3}L${x - dx * 6 - dy * 3} ${y - dy * 6 - dx * 3}Z`;
}

function toneOf({ kind, state }: FlowEdge, stop: 'loop' | 'stop'): keyof typeof arrow {
  if (state === 'pending' || state === 'skipped') return 'idle';
  if (state === 'stopped') return stop;
  if (kind !== 'next') return 'loop';
  if (state === 'running' || state === 'waiting') return 'live';
  return state === 'done' ? 'done' : 'loop';
}

/** Draws `edges` over the cards beside it. The cards carry `data-step`, `data-stage` and `data-row`. */
export function FlowArrows({ edges, testId, stop }: { edges: readonly FlowEdge[]; testId: string; stop: 'loop' | 'stop' }) {
  const layer = useRef<SVGSVGElement>(null);
  const [boxes, setBoxes] = useState<ReadonlyMap<string, Box>>(new Map());

  useLayoutEffect(() => {
    const root = layer.current?.parentElement;
    if (root == null) return;
    const cards = Array.from(root.querySelectorAll<HTMLElement>('[data-step]'));
    const measure = (): void => {
      const origin = root.getBoundingClientRect();
      setBoxes(new Map(cards.map((card) => {
        const { left, right, top, bottom } = card.getBoundingClientRect();
        return [card.dataset.step ?? '', {
          left: Math.round(left - origin.left),
          right: Math.round(right - origin.left),
          top: Math.round(top - origin.top),
          bottom: Math.round(bottom - origin.top),
          stage: card.dataset.stage ?? '',
          row: Number(card.dataset.row),
        }];
      })));
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    for (const node of [root, ...cards]) observer.observe(node);
    return () => observer.disconnect();
    // A poll can swap a card for its link, so new edges mean new nodes.
  }, [edges]);

  const drawn = edges.flatMap((edge) => {
    const [from, to] = [boxes.get(edge.from), boxes.get(edge.to)];
    if (from === undefined || to === undefined) return [];
    const paired = edges.some((other) => other.from === edge.to && other.to === edge.from);
    return [{ edge, corners: cornersOf(edge, from, to, paired), key: `${edge.kind}.${edge.from}.${edge.to}` }];
  });
  return (
    <>
      <svg className={arrowLayer} ref={layer} aria-hidden="true">
        {drawn.map(({ edge, corners, key }) => (
          <g key={key} className={arrow[toneOf(edge, stop)]}>
            <path d={`M${corners.map((point) => point.join(' ')).join('L')}`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray={edge.kind === 'next' ? undefined : '5 4'} />
            <path d={headOf(corners)} fill="currentColor" />
          </g>
        ))}
      </svg>
      {drawn.map(({ edge, corners, key }) => {
        if (edge.label === null) return null;
        const [a, b] = corners.length === 2 ? corners : corners.slice(1, 3);
        const [left, top] = [((a?.[0] ?? 0) + (b?.[0] ?? 0)) / 2, ((a?.[1] ?? 0) + (b?.[1] ?? 0)) / 2];
        return <span key={key} className={`${arrowChip} ${arrow[toneOf(edge, stop)]}`} style={{ left, top }} data-testid={`${testId}.${edge.to}`}>{edge.label}</span>;
      })}
    </>
  );
}
