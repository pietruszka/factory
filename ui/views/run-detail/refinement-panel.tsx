import type { ReactNode } from 'react';

import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import { muted } from './refinement.css';

/** A titled refinement block. `note` is the line beside the title. */
export function RefinementPanel({ title, note, children }: { title: ReactNode; note?: { text: string; testId: string }; children: ReactNode }) {
  return (
    <Panel pad="refinement">
      <SectionHeader title={title}>
        {note === undefined ? null : <span className={muted} data-testid={note.testId}>{note.text}</span>}
      </SectionHeader>
      {children}
    </Panel>
  );
}
