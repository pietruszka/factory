import { createRoot } from 'react-dom/client';
import { createHashRouter, RouterProvider } from 'react-router';

import { routes } from './routes';
import './theme.css';

const root = document.getElementById('root');
if (root) createRoot(root).render(<RouterProvider router={createHashRouter(routes)} />);
