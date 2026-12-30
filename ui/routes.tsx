import { useState, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { Navigate, Outlet, useParams, type RouteObject } from 'react-router';

import { AppWrapper } from './app';
import { createQueryClient } from './query-client';
import { GateEvidence } from './views/gate-evidence/gate-evidence';
import { RunFlow } from './views/run-detail/flow';
import { Refinement } from './views/run-detail/refinement';
import { ReviewDraft } from './views/run-detail/review';
import { RunDetail, RunEvents, RunTimeline } from './views/run-detail/run-detail';
import { RunList } from './views/run-list/run-list';
import { StepDetail } from './views/step-detail/step-detail';

function UnknownRunTab() {
  const { runId = '' } = useParams();
  return <Navigate to={`/runs/${runId}`} replace />;
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(createQueryClient);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** The only route table. Later tickets add records here. */
export const routes: RouteObject[] = [
  {
    element: <Providers><AppWrapper><Outlet /></AppWrapper></Providers>,
    children: [
      { path: '/', element: <Navigate to="/runs" replace /> },
      { path: '/runs', element: <RunList /> },
      {
        path: '/runs/:runId',
        element: <RunDetail />,
        children: [
          { index: true, element: <RunTimeline /> },
          { path: 'refinement', element: <Refinement /> },
          { path: 'gates', element: <GateEvidence /> },
          { path: 'events', element: <RunEvents /> },
          { path: 'review', element: <ReviewDraft /> },
          { path: 'flow', element: <RunFlow /> },
          // shortcut: one unknown segment, a splat also matches /runs/:runId/implement/:n which still belongs to the run list
          { path: ':tab', element: <UnknownRunTab /> },
        ],
      },
      { path: '/runs/:runId/steps/:step/:attempt?', element: <StepDetail /> },
      { path: '*', element: <Navigate to="/runs" replace /> },
    ],
  },
];
