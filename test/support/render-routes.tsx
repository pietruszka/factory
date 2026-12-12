import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, type DataRouter } from 'react-router';

import { routes } from '../../ui/routes';

export function openAt(path: string): DataRouter {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}
