import { Outlet, createBrowserRouter, type RouteObject } from 'react-router';

import { App } from './App';
import { RouteError } from './components/RouteError';

const children: RouteObject[] = [{ index: true, element: <App /> }];

// Dev-only tools. `import.meta.env.DEV` is false in production builds, so this code is removed.
if (import.meta.env.DEV) {
  children.push(
    {
      path: 'dev/upload',
      lazy: async () => ({ Component: (await import('./dev/UploadTest')).UploadTest }),
    },
    {
      path: 'dev/theme',
      lazy: async () => ({ Component: (await import('./dev/ThemePreview')).ThemePreview }),
    },
  );
}

export const routes: RouteObject[] = [
  { path: '/', element: <Outlet />, errorElement: <RouteError />, children },
];

export const router = createBrowserRouter(routes);
