import { SectionHeader } from '../../components/section-header';
import { TextButton } from '../../components/text-button';
import { viewAll } from './step-detail.css';

/** The row over a few thumbnails: which ones they are, and the button to the tab with all of them. */
export function StripHeader({ line, lineClass, total, testId, onViewAll }: {
  line: string;
  lineClass: string;
  total: number;
  testId: string;
  onViewAll: () => void;
}) {
  return (
    <SectionHeader variant="step">
      <p className={lineClass} data-testid={`${testId}.strip`}>{line}</p>
      <TextButton className={viewAll} testId={`${testId}.view-all`} onClick={onViewAll}>{`View all ${total} \u2192`}</TextButton>
    </SectionHeader>
  );
}
