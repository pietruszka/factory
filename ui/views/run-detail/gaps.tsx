import { namedGap, namedGaps } from './run-detail.css';

export function Gaps({ gaps }: { gaps: readonly string[] }) {
  if (gaps.length === 0) return null;
  return (
    <ul className={namedGaps}>
      {gaps.map((gap) => (
        <li key={gap} className={namedGap} data-testid={`run-detail.gap.${gap}`}>{gap}</li>
      ))}
    </ul>
  );
}
