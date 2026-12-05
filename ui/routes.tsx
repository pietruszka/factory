import { Navigate, type RouteObject } from 'react-router';

import { RunList } from './run-list';

/** The only route table. Later tickets add records here. */
export const routes: RouteObject[] = [
  { path: '/', element: <Navigate to="/runs" replace /> },
  { path: '/runs', element: <RunList /> },
  { path: '*', element: <Navigate to="/runs" replace /> },
];
