import type { ReactNode } from 'react';

import { SectionHeader } from '../../components/section-header';
import { groupBox, note } from './step-detail.css';

/** A titled block inside a flow C Outputs card. `about` is the line beside the title. */
export function OutputGroup({ title, about, children }: { title: string; about: string; children: ReactNode }) {
  return (
    <section className={groupBox}>
      <SectionHeader title={title}><span className={note}>{about}</span></SectionHeader>
      {children}
    </section>
  );
}
