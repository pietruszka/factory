import { useEffect } from 'react';
import { useSearchParams } from 'react-router';

import { parseStepName } from '../../../src/event-log/step-id';
import { outputLayout } from './output-layout';

export type StepTab = 'overview' | 'conversation' | 'screenshots' | 'mockups';

const SHOT_NAME = /^\d{2,}\.png$/;

/** The tab with this step's pictures. Null for a step that saves none. */
function picturesTab(step: string): 'screenshots' | 'mockups' | null {
  if (parseStepName(step)?.kind === 'build') return 'screenshots';
  return outputLayout(step) === 'mockup' ? 'mockups' : null;
}

function chosenTab(step: string, tab: string | null): StepTab {
  if (tab === 'conversation') return 'conversation';
  const pictures = picturesTab(step);
  return pictures !== null && tab === pictures ? pictures : 'overview';
}

/** `?tab=` and `?shot=` of the step page. `shot` is null unless the Screenshots or Mockups tab is open on a file name. */
export function useStepTab(step: string) {
  const [params, setSearchParams] = useSearchParams();
  const tab = chosenTab(step, params.get('tab'));
  const named = params.get('shot');
  // A mockup PNG is named after its frame, so only the list of the version can tell a valid name.
  const shot = named !== null && (tab === 'mockups' || (tab === 'screenshots' && SHOT_NAME.test(named))) ? named : null;
  const pictures = picturesTab(step) ?? 'overview';
  function go(nextTab: StepTab, nextShot: string | null): void {
    const copy = new URLSearchParams(params);
    if (nextTab === 'overview') copy.delete('tab');
    else copy.set('tab', nextTab);
    if (nextShot === null) copy.delete('shot');
    else copy.set('shot', nextShot);
    setSearchParams(copy);
  }
  const asked = params.get('tab');
  const stray = (asked === 'screenshots' || asked === 'mockups') && tab !== asked;
  useEffect(() => {
    if (!stray) return;
    setSearchParams((current) => {
      const copy = new URLSearchParams(current);
      copy.delete('tab');
      copy.delete('shot');
      return copy;
    }, { replace: true });
  }, [stray, setSearchParams]);
  return {
    tab,
    shot,
    setTab: (next: StepTab) => go(next, null),
    viewShots: () => go(pictures, null),
    openShot: (file: string) => go(pictures, file),
    closeShot: () => go(pictures, null),
  };
}
