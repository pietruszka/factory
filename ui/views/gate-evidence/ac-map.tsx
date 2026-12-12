import { heading, mapList } from './gate-evidence.css';

export function AcMap({ lines }: { lines: readonly string[] }) {
  return (
    <section>
      <h2 className={heading}>AC-to-test map</h2>
      <ul className={mapList}>
        {lines.map((line) => (
          <li key={line} data-testid={`gate-evidence.map.${line}`}>{line}</li>
        ))}
      </ul>
    </section>
  );
}
