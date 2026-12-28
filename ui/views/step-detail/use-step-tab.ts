import { useEffect } from 'react';
import { useSearchParams } from 'react-router';

export type StepTab = 'overview' | 'conversation' | 'screenshots';

const SHOT_NAME = /^\d{2,}\.png$/;

function chosenTab(step: string, tab: string | null): StepTab {
  if (tab === 'conversation') return 'conversation';
  if (tab === 'screenshots' && step === 'build') return 'screenshots';
  return 'overview';
}

/** `?tab=` and `?shot=` of the step page. `shot` is null unless the Screenshots tab is open on a valid file name. */
export function useStepTab(step: string) {
  const [params, setSearchParams] = useSearchParams();
  const tab = chosenTab(step, params.get('tab'));
  const named = params.get('shot');
  const shot = tab === 'screenshots' && named !== null && SHOT_NAME.test(named) ? named : null;
  function go(nextTab: StepTab, nextShot: string | null): void {
    const copy = new URLSearchParams(params);
    if (nextTab === 'overview') copy.delete('tab');
    else copy.set('tab', nextTab);
    if (nextShot === null) copy.delete('shot');
    else copy.set('shot', nextShot);
    setSearchParams(copy);
  }
  const stray = step !== 'build' && params.get('tab') === 'screenshots';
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
    openShot: (file: string) => go('screenshots', file),
    closeShot: () => go('screenshots', null),
  };
}
